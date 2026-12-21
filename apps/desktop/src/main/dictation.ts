import { app, systemPreferences, type BrowserWindow, type Session as WebSession } from "electron";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { speechResult } from "../shared/dictation";
import { spawnChild } from "./children";
import { appWindow, emit, type Handlers } from "./ipc";
import { parseAs } from "./json";

const helper = () => path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, "..", "native"), "void-dictation");
const supported = () => process.platform === "darwin" && process.arch === "arm64" && parseInt(process.getSystemVersion(), 10) >= 26 && existsSync(helper());
// A visible preview can use mock AI with real dictation. Hidden checks never open the microphone.
const checks = process.argv.includes("--hidden") || process.argv.includes("--smoke-test") || process.argv.includes("--mock-dictation");

/** One owner, even while macOS is still asking for permission. A late answer must never reopen the microphone. */
interface Session {
  id: string;
  helper?: Helper;
  listening?: boolean;
  stopping?: NodeJS.Timeout;
}
let active: Session | null = null;

/** One helper process per recording. `ready`: its model is loaded. */
interface Helper {
  child: ChildProcess;
  ready: boolean;
  session?: Session;
}
/** Waking macOS's speech and audio services takes seconds, so a spare helper does it ahead, with the microphone off. */
let spare: Helper | null = null;
let spareExpires: NodeJS.Timeout | undefined;

function finish(session: Session, error?: string) {
  if (active !== session) return;
  active = null;
  clearTimeout(session.stopping);
  session.helper?.child.kill();
  emit("dictation:update", session.id, error ? { type: "error", message: error } : { type: "finished" });
  if (appWindow()?.isFocused()) prepare();
}

function stop(session: Session, cancel: boolean) {
  const stdin = session.helper?.child.stdin;
  if (cancel || !session.listening || !stdin) return finish(session);
  if (session.stopping) return;
  // Keep reading: the recognizer can revise the last few words as it drains.
  stdin.end("stop\n");
  wait(session);
}

/** Draining takes a moment once the model is loaded. Until then, loading it can take several seconds more. */
function wait(session: Session) {
  clearTimeout(session.stopping);
  const ms = session.helper?.ready ? 5000 : 30000;
  session.stopping = setTimeout(() => finish(session, "Dictation took too long to finish. Check the last few words."), ms);
}

function discard(proc: Helper) {
  if (spare === proc) {
    spare = null;
    clearTimeout(spareExpires);
  }
  proc.child.kill();
}

/** A spare (`waits`) loads the model and keeps the microphone off until a recording sends it "start". */
function launch(waits: boolean): Helper {
  const child = spawnChild(helper(), waits ? ["--wait"] : [], { stdio: ["pipe", "pipe", "ignore"] });
  const proc: Helper = { child, ready: false };
  // A spare that ends before a recording takes it is only discarded: the next recording starts a helper of its own.
  const end = (error?: string) => proc.session ? finish(proc.session, error) : discard(proc);
  const fail = () => end("Dictation stopped unexpectedly. Try again.");
  child.on("error", fail);
  child.stdin?.on("error", fail);
  child.once("close", (code) => code === 0 ? end() : fail());
  if (!child.stdout) {
    fail();
    return proc;
  }
  const lines = createInterface({ input: child.stdout });
  lines.on("error", fail);
  lines.on("line", (line) => {
    const result = parseAs(line, speechResult);
    if (!result) return fail();
    if (result.type === "error") return end(result.message);
    if (result.type === "ready") proc.ready = true;
    const session = proc.session;
    if (!session || active !== session) return;
    if (result.type === "ready") {
      if (session.stopping) wait(session);
      return;
    }
    if (result.type === "listening") session.listening = true;
    emit("dictation:update", session.id, result);
  });
  return proc;
}

/** Only once microphone access is granted: a spare must never be what prompts for it. */
function prepare() {
  if (checks || spare || active || !supported() || systemPreferences.getMediaAccessStatus("microphone") !== "granted") return;
  const proc = launch(true);
  spare = proc;
  // The speech service keeps the model loaded for a waiting spare. Let it go when nobody dictates.
  spareExpires = setTimeout(() => discard(proc), 5 * 60_000);
}

function record(session: Session) {
  const proc = spare ?? launch(false);
  if (proc === spare) {
    spare = null;
    clearTimeout(spareExpires);
    proc.child.stdin?.write("start\n");
  }
  proc.session = session;
  session.helper = proc;
}

export const dictationHandlers = {
  startDictation: async (id) => {
    const win = appWindow();
    if (checks || !supported() || !win?.isFocused()) throw new Error("Dictation isn’t available here.");
    if (active) finish(active);
    const session: Session = { id };
    active = session;
    try {
      const allowed = await systemPreferences.askForMediaAccess("microphone");
      if (active !== session) return;
      if (!allowed) return finish(session, "Allow microphone access in System Settings › Privacy & Security › Microphone, then reopen Void.");
      // macOS can deliver Allow just before dismissing the permission prompt and returning focus to Void.
      if (!win.isFocused()) await once(win, "focus", { signal: AbortSignal.timeout(1500) }).catch(() => {});
      if (active !== session) return;
      if (!win.isFocused()) return finish(session, "Return to Void and start dictation again.");
      record(session);
    } catch {
      finish(session, "Couldn’t open the microphone. Check microphone access in System Settings.");
    }
  },
  stopDictation: (id, cancel) => {
    if (active?.id === id) stop(active, cancel);
  },
  prepareDictation: () => prepare(),
} satisfies Partial<Handlers>;

/** The microphone grant belongs to native dictation. Embedded pages must not inherit it. */
export function blockPageMicrophone(web: WebSession) {
  web.setPermissionCheckHandler((_contents, permission, _origin, details) => permission !== "media" || details.mediaType === "video");
  web.setPermissionRequestHandler((_contents, permission, allow, details) => {
    const cameraOnly = "mediaTypes" in details && details.mediaTypes.length === 1 && details.mediaTypes[0] === "video";
    allow(permission !== "media" || cameraOnly);
  });
}

export const dictationWindow = {
  // Pass it to the sandboxed preload before the first draw. Checks can simulate speech without ever asking for audio.
  args: () => (checks ? process.argv.includes("--mock-dictation") : supported()) ? ["--void-dictation"] : [],
  watch(win: BrowserWindow) {
    const cancel = () => {
      if (active) finish(active);
    };
    win.webContents.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) cancel();
    });
    win.webContents.on("render-process-gone", cancel);
    win.on("unresponsive", cancel);
    win.on("closed", () => {
      cancel();
      if (spare) discard(spare);
    });
    win.on("focus", prepare);
    // The initial system prompt can take focus itself. Check focus again when it returns.
    win.on("blur", () => {
      if (active?.helper) stop(active, false);
    });
  },
};
