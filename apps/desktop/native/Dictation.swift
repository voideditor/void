// One process per recording. Only text, recording status and mic levels cross the pipe to Void.
import Accelerate
import AVFoundation
import Speech

private struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

@MainActor
private func send(_ event: [String: Any]) {
    guard var line = try? JSONSerialization.data(withJSONObject: event) else { return }
    line.append(10)
    FileHandle.standardOutput.write(line)
}

// The microphone is on. A model download that finishes then hands back to listening.
@MainActor private var recording = false

@MainActor
private func makeTranscriber() async throws -> SpeechTranscriber {
    guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: .current) else {
        throw Failure("On-device dictation doesn’t support this Mac’s language.")
    }
    let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        send(["type": "installing"])
        try await request.downloadAndInstall()
        if recording { send(["type": "listening"]) }
    }
    return transcriber
}

// A converter can ask for more audio several times in a single call. Supply each buffer only once.
private func convert(_ audio: AVAudioPCMBuffer, with converter: AVAudioConverter) throws -> AVAudioPCMBuffer {
    let format = converter.outputFormat
    let frames = ceil(Double(audio.frameLength) * format.sampleRate / audio.format.sampleRate)
    guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)) else {
        throw Failure("Couldn’t prepare microphone audio.")
    }
    var supplied = false
    var error: NSError?
    let result = converter.convert(to: output, error: &error) { _, status in
        if supplied {
            status.pointee = .noDataNow
            return nil
        }
        supplied = true
        status.pointee = .haveData
        return audio
    }
    if let error { throw error }
    guard result != .error else { throw Failure("Couldn’t convert microphone audio.") }
    return output
}

// Use the loudest input channel. Map -54…-12 dBFS to the meter's full range.
private func level(_ audio: AVAudioPCMBuffer) -> Float {
    guard audio.frameLength > 0, let channels = audio.floatChannelData else { return 0 }
    var loudest: Float = 0
    for channel in 0..<Int(audio.format.channelCount) {
        var rms: Float = 0
        vDSP_rmsqv(channels[channel], vDSP_Stride(audio.stride), &rms, vDSP_Length(audio.frameLength))
        if rms.isFinite { loudest = max(loudest, rms) }
    }
    guard loudest > 0 else { return 0 }
    return min(1, max(0, (20 * log10(loudest) + 54) / 42))
}

// AVAudioNode gives its tap a copy. Hand it off once, read-only, for conversion off the audio thread.
private struct Sample: @unchecked Sendable {
    let buffer: AVAudioPCMBuffer
}

private typealias Microphone = AsyncThrowingStream<Sample, Error>

@MainActor private var spareEngine: AVAudioEngine?

// Setting up the audio system takes seconds in a new process. Reading the input's format does it without starting the
// microphone. A device that changes meanwhile leaves the engine stale, so recording makes a new one.
@MainActor
private func prepareEngine() {
    let engine = AVAudioEngine()
    _ = engine.inputNode.outputFormat(forBus: 0)
    spareEngine = engine
    _ = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { _ in
        MainActor.assumeIsolated {
            if spareEngine === engine { spareEngine = nil }
        }
    }
}

// Hands the microphone's audio to `heard`, which keeps all of it until the model is ready to read it.
@MainActor
private func record(_ mic: Microphone, from source: Microphone.Continuation, to heard: Microphone.Continuation) async throws {
    let engine = spareEngine ?? AVAudioEngine()
    spareEngine = nil
    let node = engine.inputNode
    let hardware = node.inputFormat(forBus: 0)
    let native = node.outputFormat(forBus: 0)
    guard hardware.sampleRate > 0, hardware.channelCount > 0, native.sampleRate > 0, native.channelCount > 0 else {
        throw Failure("Connect a microphone and try again.")
    }
    let changed = Failure("The microphone changed. Start dictation again.")
    let change = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange,
                                                        object: engine, queue: nil) { _ in
        source.finish(throwing: changed)
    }
    node.installTap(onBus: 0, bufferSize: 1024, format: nil) { @Sendable buffer, _ in
        source.yield(Sample(buffer: buffer))
    }
    defer {
        NotificationCenter.default.removeObserver(change)
        engine.stop()
        node.removeTap(onBus: 0)
    }
    do {
        try engine.start()
        recording = true
        send(["type": "listening"])
        var nextLevel = ContinuousClock.now
        for try await sample in mic {
            let audio = sample.buffer
            guard audio.format == native else { throw changed }
            guard audio.frameLength > 0 else { continue }
            if .now >= nextLevel {
                send(["type": "level", "level": level(audio)])
                nextLevel = .now + .milliseconds(40)
            }
            heard.yield(sample)
        }
        heard.finish()
    } catch {
        heard.finish(throwing: error)
        throw error
    }
}

// A tentative phrase may become final without being sent again. Keep every phrase until a
// more recent transcription covers its audio, even if the next phrase is already underway.
private struct Transcript {
    private var phrases: [(range: CMTimeRange, text: String, final: Bool)] = []
    var isFinal: Bool { phrases.last?.final ?? true }

    mutating func update(_ text: String, in range: CMTimeRange, final: Bool) -> String {
        phrases.removeAll {
            $0.range.start == range.start || ($0.range.end > range.start && $0.range.start < range.end)
        }
        let next = phrases.firstIndex { $0.range.start > range.start } ?? phrases.endIndex
        phrases.insert((range, text, final), at: next)
        return phrases.map(\.text).joined()
    }
}

// Reads everything `heard` kept, from the first word, once the model is loaded.
@MainActor
private func transcribe(_ heard: Microphone, stopping source: Microphone.Continuation) async throws {
    let transcriber = try await makeTranscriber()
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
        throw Failure("Couldn’t load the dictation model for this language.")
    }
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let (audio, input) = AsyncStream<AnalyzerInput>.makeStream()
    defer { input.finish() }
    let results = Task {
        do {
            var transcript = Transcript()
            for try await result in transcriber.results {
                let text = transcript.update(String(result.text.characters), in: result.range, final: result.isFinal)
                send(["type": "text", "text": text, "isFinal": transcript.isFinal])
            }
        } catch {
            source.finish(throwing: error)
            throw error
        }
    }
    try await analyzer.start(inputSequence: audio)
    send(["type": "ready"])
    var converter: AVAudioConverter?
    for try await sample in heard {
        if converter == nil {
            converter = AVAudioConverter(from: sample.buffer.format, to: format)
            converter?.primeMethod = .none
        }
        guard let converter else { throw Failure("Couldn’t convert microphone audio.") }
        let converted = try convert(sample.buffer, with: converter)
        if converted.frameLength > 0 { input.yield(AnalyzerInput(buffer: converted)) }
    }
    input.finish()
    // With no audio at all, there's nothing to finalize, and finalizing would wait forever.
    guard converter != nil else { return await analyzer.cancelAndFinishNow() }
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    try await results.value
}

@main
struct Dictation {
    static func main() async {
        let (mic, source) = Microphone.makeStream()
        // A spare (--wait) gets ready with the microphone off, then records once Void sends "start".
        let waits = CommandLine.arguments.contains("--wait")
        let (started, start) = AsyncStream<Void>.makeStream()
        DispatchQueue.global().async {
            // A closed pipe means the parent is gone. Only an explicit stop needs final results.
            if waits, readLine() != "start" { exit(0) }
            start.finish()
            guard readLine() == "stop" else { exit(0) }
            source.finish()
        }
        do {
            guard SpeechTranscriber.isAvailable else {
                throw Failure("On-device dictation isn’t available on this Mac.")
            }
            if waits { prepareEngine() }
            // Waking the speech service and loading its model can take seconds. Listen meanwhile and keep the audio.
            let (heard, keep) = Microphone.makeStream()
            let recording = Task {
                for await _ in started {}
                try await record(mic, from: source, to: keep)
            }
            try await transcribe(heard, stopping: source)
            try await recording.value
        } catch {
            send(["type": "error", "message": error.localizedDescription])
            exit(1)
        }
    }
}
