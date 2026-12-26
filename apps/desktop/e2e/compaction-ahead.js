// Summaries begun ahead of the window (src/main/compactor.ts), checked every way they can go, without the app or a real model:
// the very code a reply runs (agent/stream.ts's replyChunks: the AI SDK's loop and its steering, compactor.ts) is given a
// scripted model and a tool whose results grow the chat. Each message carries a marker («h3», «t12»…) and the model's
// summaries list the markers they were sent. So every call shows what the model knew: all that's been said, each once,
// either in the summary or after it as it was, the newest as they were, in order (nothing lost, nothing twice), each tool
// call with its result. Each reply is saved as the app saves it and read back as the next reply reads it (fromLatest): what
// the model's sent then is all that's been said, as before. Where a summary's begun, gone on from, awaited or given up is
// checked against the rule, from the sizes the reply saw; no summary's request outlives its reply. After each reply, as the
// app does, the chat's summary is carried to the next (compactor.ts's carry), which takes it, goes on from it, awaits it or gives
// it up as the rule says. Scenarios for each way first, then hundreds made at random.
// Usage: node e2e/compaction-ahead.js [count] [seed]; ONLY=n runs only the nth made at random (a failure's, again).
const path = require("node:path");

const APP = path.join(__dirname, "..");
const dist = (file) => require(path.join(APP, "dist", file));
const { carriedDone, carry, Compactor, measuredSize, stepSize } = dist("main/compactor.js");
const { estimate, fromLatest } = dist("main/compaction.js");
const { replyChunks } = dist("main/agent/stream.js");
const { savedPart } = dist("shared/compacting.js");
const { weave } = dist("shared/messages.js");

const COUNT = Number(process.argv[2] ?? 500);
const SEED = Number(process.argv[3] ?? 20261213);
const SYSTEM = "You are a test agent: grow the chat as you're told, then say you're done.";
const W = 200_000;
// The rule (src/main/compaction.ts): compacted at the window less 15% of it (at least 16k of one of 64k or more), a summary
// begun ahead 15% of that before it (at most 60k).
const capOf = (window) => window - Math.max(Math.floor(window * 0.15), window >= 64_000 ? 16_000 : 0);
const beginOf = (window) => capOf(window) - Math.min(60_000, Math.floor(capOf(window) * 0.15));

let failures = 0;
let checks = 0;
function check(ok, what, got) {
  checks++;
  if (ok) return true;
  failures++;
  console.log(`FAIL ${what}${got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  return false;
}

const MARK = /«[a-z]\d+»/g;
const marks = (value) => (typeof value === "string" ? value : JSON.stringify(value ?? "")).match(MARK) ?? [];
const unique = (list) => [...new Set(list)];
const filler = (tokens) => "lorem ".repeat(Math.max(0, Math.round((tokens * 4) / 6)));
const textOf = (m) => (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p) => (p.type === "text" ? p.text : "")).join("") : "");
const isCheckpoint = (m) => m?.role === "user" && textOf(m).startsWith("<conversation-checkpoint>");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 30; i++) await tick();
};
/** `promise`, or the signal's reason once it's aborted. */
const orAbort = (promise, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    promise.then(resolve, reject);
  });
const finish = (reason, input, output) => ({
  type: "finish",
  finishReason: { unified: reason, raw: undefined },
  usage: { inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: output, text: output, reasoning: undefined } },
});
const streamOf = (parts) =>
  new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
const textParts = (text, input, reason = "stop") => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" }, finish(reason, input, estimate(text))];

let unhandled = [];
process.on("unhandledRejection", (error) => unhandled.push(String(error?.stack ?? error)));

/**
 * What a model's sent (its messages, the summary first if there is one) against all that's been said (`known`, in order):
 * nothing lost, nothing twice, the newest as they were and in order, each tool call with its result.
 */
function checkContext(chat, messages, where) {
  const known = chat.known;
  const checkpoint = isCheckpoint(messages[0]) ? messages[0] : null;
  const rest = checkpoint ? messages.slice(1) : messages;
  const inSummary = new Set(checkpoint ? marks(textOf(checkpoint)) : []);
  const asIs = rest.flatMap((m) => unique(marks(m.content)));
  // Steering taken in at this call is said now.
  const all = [...known, ...asIs.filter((m) => m.startsWith("«s") && !known.includes(m))];
  const lost = all.filter((m) => !inSummary.has(m) && !asIs.includes(m) && !chat.lossy.has(m));
  const twice = asIs.filter((m, i) => inSummary.has(m) || asIs.indexOf(m) !== i);
  const unknown = [...inSummary, ...asIs].filter((m) => !all.includes(m));
  const newest = all.slice(all.length - asIs.length);
  check(lost.length === 0, `${where}: nothing said is lost (each in the summary or after it)`, lost);
  check(twice.length === 0, `${where}: nothing's sent twice`, twice);
  check(unknown.length === 0, `${where}: nothing's sent that wasn't said`, unknown);
  check(asIs.join() === newest.join(), `${where}: what's after the summary is the newest, as it was, in order`, { asIs, newest });
  check(!rest.some(isCheckpoint), `${where}: one summary, first`);
  const calls = new Set();
  const results = new Set();
  for (const part of rest.flatMap((m) => (Array.isArray(m.content) ? m.content : []))) {
    if (part.type === "tool-call") calls.add(part.toolCallId);
    if (part.type !== "tool-result") continue;
    check(calls.has(part.toolCallId), `${where}: a tool's result comes after its call`, part.toolCallId);
    results.add(part.toolCallId);
  }
  check([...calls].every((id) => results.has(id)), `${where}: each tool call has its result`, [...calls].filter((id) => !results.has(id)));
  return { checkpoint, all };
}

/** A reply: the user's ask, then the model's steps as `plan` has them, alongside its summaries, steering and stopping. */
async function reply(chat, plan, s, ai, Mock, stats, where) {
  const ask = `«u${++chat.n.u}»`;
  chat.history.push({ id: `u${chat.n.u}`, role: "user", parts: [{ type: "text", text: `${ask} ${plan.ask ? filler(plan.ask) : "Go on."}` }] });
  chat.known.push(ask);
  const run = { calls: [], summaries: [], sizes: [], events: [], steered: [], outcomes: [], starts: new Map(), aheads: 0, syncs: 0, rejecting: false, lastUsage: undefined, chunks: new Set(), ended: false };
  // The summary carried to it, as the reply begins (one failed is given up, not taken).
  const carried = chat.held && chat.held.mode !== "fail" ? chat.held : null;
  run.started = (n) => {
    if (!run.starts.has(n)) run.starts.set(n, Promise.withResolvers());
    return run.starts.get(n).promise;
  };
  run.nextWait = () => {
    const waiting = Promise.withResolvers();
    chat.waits.push(waiting.resolve);
    return waiting.promise;
  };
  const cap = s.window ? capOf(s.window) : Infinity;

  const model = new Mock({
    provider: "fake",
    modelId: "fake",
    doStream: async (call) => {
      const input = estimate(JSON.stringify(call.prompt));
      // A summary's request: offered the reply's tools as its calls are (to read their prompt cache), asked for one in words.
      if (/You MUST summarize the conversation above|Update the existing checkpoint in the conversation above/.test(textOf(call.prompt.at(-1) ?? {}))) return summarize(call, input);
      if (s.limit && input > s.limit) {
        run.rejecting = true;
        throw new Error(`prompt is too long: ${input} tokens > ${s.limit} maximum`);
      }
      run.rejecting = false;
      const n = run.calls.length;
      run.calls.push({ input });
      run.started(n);
      run.starts.get(n).resolve();
      if (plan.stop === n) {
        run.controller.abort();
        return orAbort(new Promise(() => {}), call.abortSignal);
      }
      // A summary that's done (or fails) at once is so before the model goes on: its request may not have come yet.
      for (let i = 0; i < 10_000 && run.compactions.aheadDone === false; i++) {
        const going = [...run.summaries, ...chat.summaries].filter((r) => (r.kind === "ahead" || r.kind === "carried") && !r.settled).at(-1);
        if (going && going.mode !== "now" && going.mode !== "fail") break;
        await tick();
      }
      const { checkpoint } = checkContext(chat, call.prompt.filter((m) => m.role !== "system"), `${where}, call ${n}`);
      run.lastCheckpoint = checkpoint ? textOf(checkpoint) : null;
      const step = plan.steps[n] ?? { say: true };
      if (step.grow) {
        const k = ++chat.n.c;
        return { stream: streamOf([{ type: "tool-call", toolCallId: `call-${k}`, toolName: "grow", input: JSON.stringify({ size: step.grow, mark: `«c${k}»` }) }, finish("tool-calls", input, 20)]) };
      }
      return { stream: streamOf(textParts(`«a${++chat.n.a}» Done.`, input)) };
    },
  });

  /** A summary's request: what it's for (begun ahead, at the ceiling, or rejected as too long), done as its mode says. */
  async function summarize(call, input) {
    const k = run.calls.length;
    const kind = run.ended ? "carried" : run.rejecting ? "overflow" : (run.sizes[k] ?? 0) >= cap ? "sync" : "ahead";
    const modes = { carried: () => s.carried?.[chat.carries++], ahead: () => plan.summaries?.[run.aheads++], sync: () => plan.syncSummaries?.[run.syncs++], overflow: () => "now" };
    const mode = modes[kind]() ?? "now";
    const record = { kind, mode, step: k, settled: false, aborted: false };
    (kind === "carried" ? chat.summaries : run.summaries).push(record);
    const said = call.prompt.filter((m) => m.role !== "system");
    const seen = unique(marks(said));
    const all = [...chat.known, ...seen.filter((m) => m.startsWith("«s") && !chat.known.includes(m))];
    const last = Math.max(-1, ...seen.map((m) => all.indexOf(m)));
    check(/summarize the conversation above|Update the existing checkpoint in the conversation above/.test(textOf(said.at(-1))), `${where}: a summary's asked for in its template`);
    check(seen.every((m) => all.includes(m)), `${where}: a summary's sent only what was said`, seen.filter((m) => !all.includes(m)));
    // Rejected as too long, the chat's sent as text shortened to fit (compaction.ts): what it leaves out may be lost.
    // Too long for its request, any summary is (shortened as it must be, oldest first): a window under 107k has no room past
    // its ceiling for the chat as it is. One begun ahead, below the ceiling, has, where a window's any bigger.
    const asText = said.length === 1;
    record.asText = asText;
    if (kind === "overflow" || asText) {
      for (const m of all) if (!seen.includes(m)) chat.lossy.add(m);
    } else check(all.slice(0, last + 1).every((m) => seen.includes(m) || chat.lossy.has(m)), `${where}: a summary's sent the chat from its start, whole`, { kind, mode, missing: all.slice(0, last + 1).filter((m) => !seen.includes(m)), said: said.map((m) => `${m.role}: ${textOf(m).slice(0, 60)}`).slice(0, 4), lossy: [...chat.lossy].slice(0, 8) });
    // Begun ahead, below the ceiling, it's sent the chat as it is; carried from a reply's end, unless the chat's past what one
    // request may carry (as the compaction at the next reply's start would be, cut to fit).
    const room = Math.max(capOf(s.window ?? 200e3), (s.window ?? 200e3) - 16_000);
    const past = kind === "carried" && (run.sizes.at(-1) ?? 0) > room - 4_000;
    if ((kind === "ahead" || kind === "carried") && s.window >= 120e3 && !past) check(!asText, `${where}: a summary begun ahead is sent the chat as it is`, { kind, mode, input, sizes: run.sizes });
    // Sent as text, nothing of it's cached, so it's offered no tools.
    check(call.prompt[0]?.role === "system" && call.prompt[0].content === SYSTEM && (call.tools ?? []).some((t) => t.name === "grow") === !asText, `${where}: a summary's request starts as the reply's calls do (its cache)`, { asText, tools: call.tools?.length });
    if (kind === "ahead" || kind === "carried") record.update = isCheckpoint(said[0]);
    try {
      if (mode === "late" || mode === "late-fail") await orAbort(run.nextWait(), call.abortSignal);
      if (mode === "never") await orAbort(new Promise(() => {}), call.abortSignal);
      if (typeof mode === "object") await orAbort(Promise.race([run.started(mode.after), run.nextWait()]), call.abortSignal);
      if (mode === "fail" || mode === "late-fail") throw new Error("The summary failed.");
      return { stream: streamOf(textParts(`## Objective\n- Go on.\n\n## Important Context\n- Seen: ${seen.join(" ")}`, input)) };
    } catch (error) {
      record.aborted = !!call.abortSignal?.aborted;
      throw error;
    } finally {
      record.settled = true;
    }
  }

  const tools = {
    grow: ai.tool({
      description: "Adds a result of the given size to the chat.",
      inputSchema: ai.jsonSchema({ type: "object", properties: { size: { type: "number" }, mark: { type: "string" } }, required: ["size", "mark"] }),
      execute: async ({ size, mark }) => {
        const k = run.calls.length - 1;
        if (plan.steer?.includes(k)) {
          const j = ++chat.n.s;
          const text = `«s${j}» And this too.`;
          run.steered.push({ id: `s${j}`, role: "user", parts: [{ type: "text", text }] });
          run.outcomes.push(run.steering.steer({ role: "user", content: [{ type: "text", text }] }, { id: `s${j}` }));
        }
        return `${mark.replace("«c", "«t")} ${filler(size)}`;
      },
    }),
  };
  const { compaction, after, messages } = await fromLatest(chat.history, tools);
  const usageOf = (m) => (m.role === "assistant" ? chat.history.find((t) => t.id === m.id)?.usage : undefined);
  const startSize = measuredSize(usageOf, after) ?? estimate(JSON.stringify(messages)) + estimate(SYSTEM) + estimate(JSON.stringify(Object.keys(tools)));
  run.sizes.push(startSize);
  run.controller = new AbortController();
  run.compactions = new Compactor({ model, system: SYSTEM, tools, window: s.window, signal: run.controller.signal, latest: compaction, startSize: () => startSize, chat: chat.key, after, resumed: false });
  run.steering = ai.experimental_createSteering();
  const chunks = await replyChunks({
    model,
    modelId: "fake",
    system: SYSTEM,
    messages,
    tools,
    compactions: run.compactions,
    steering: run.steering,
    stopWhen: [ai.stepCountIs(60)],
    onStepFinish: (step) => {
      run.sizes.push(stepSize(step));
      chat.known.push(...unique([...(step.experimental_steeringMessages ?? []).flatMap((m) => marks(m.content)), ...step.response.messages.flatMap((m) => marks(m.content))]));
      run.lastUsage = (step.usage.inputTokens ?? 0) + (step.usage.outputTokens ?? 0) || undefined;
    },
    signal: run.controller.signal,
    from: chat.history.length,
  });
  run.chat = chat;
  const [toWatch, toRead] = chunks.tee();
  const watching = watch(toWatch, run, where);
  let message = null;
  const timeout = setTimeout(() => {
    check(false, `${where}: the reply ends`);
    run.controller.abort();
  }, 30_000);
  for await (const m of ai.readUIMessageStream({ stream: toRead })) message = m;
  await watching;
  clearTimeout(timeout);
  await settle();
  const normal = run.chunks.has("finish") && !run.chunks.has("abort") && !run.chunks.has("error");
  // Made as the reply ended (after its last step, no call after it): compacted there.
  if (normal) for (const event of run.events) if (event.kind === "swap" && event.k === run.steps) event.kind = "end";
  // A call rejected as too long a second time in a reply ends it (compaction.ts makes one again once).
  if (plan.stop === undefined && !plan.syncSummaries?.includes("fail") && s.window && s.limit >= s.window) check(normal, `${where}: the reply ends as the model ends it`, [...run.chunks]);
  check(run.summaries.every((r) => r.settled), `${where}: no summary's request outlives the reply`, run.summaries);
  check(unhandled.length === 0, `${where}: nothing's left unhandled`, unhandled);
  unhandled = [];
  const outcomes = await Promise.all(run.outcomes);
  if (normal) check(outcomes.every((o) => o.type === "delivered"), `${where}: all steering's taken in`, outcomes);
  check(!message?.parts.some((p) => p.type === "data-compaction" && p.data?.compacting), `${where}: however it ends, no Compacting is left showing`);
  if (normal && s.window && !run.summaries.some((r) => r.kind === "overflow")) rule(run, s, where, stats, carried);
  count(run, outcomes, stats);

  // Saved as the app saves it (ai.ts's saveReply), then read back as the next reply reads it.
  const parts = message ? message.parts.filter(savedPart) : [];
  const saved = parts.some((p) => p.type !== "step-start" && p.type !== "steering-message");
  const woven = saved ? weave(run.steered, parts).map((piece, i) => ("user" in piece ? piece.user : { id: i === 0 ? message.id : `${message.id}-${i}`, role: "assistant", parts: piece.parts })) : run.steered;
  const usage = run.compactions.unmeasured ? undefined : run.lastUsage;
  const newest = [...woven].reverse().find((m) => m.role === "assistant");
  if (newest && usage) newest.usage = usage;
  chat.history.push(...woven);
  // Steering never taken in is saved after the reply, as the user's.
  for (const piece of woven) for (const m of piece.role === "user" ? marks(piece.parts) : []) if (!chat.known.includes(m)) chat.known.push(m);
  for (const p of woven.flatMap((m) => m.parts)) if (p.type === "data-compaction") check(typeof p.data?.summary === "string" && typeof p.data.recent === "string" && Number.isInteger(p.data.kept), `${where}: only compactions made are saved`, p.data);
  const back = await fromLatest(chat.history, tools);
  const { checkpoint } = checkContext(chat, back.messages, `${where}, read back`);
  const endedCompacted = run.events.some((e) => e.kind === "end");
  if (normal && !endedCompacted) check((checkpoint ? textOf(checkpoint) : null) === run.lastCheckpoint, `${where}: read back, it has the summary its last call had`);
  if (run.compactions.unmeasured) check(usage === undefined, `${where}: compacted since its last call was measured, it saves no measure of the chat it was`);
  // Compacted and saved with no call since, it's unmeasured: what's saved of it isn't measured as the chat it was before.
  const compactedLast = run.events.filter((e) => e.kind === "swap" || e.kind === "sync" || e.kind === "end").at(-1);
  if (compactedLast && compactedLast.k >= run.steps) check(run.compactions.unmeasured, `${where}: compacted after its last step ended, it's unmeasured`, { compactedLast, steps: run.steps });
  if (!run.chunks.has("error")) {
    // As ai.ts does once it's saved: the chat's summary carried to the next reply, near its window (or the one carried kept).
    run.ended = true;
    const before = chat.summaries.length;
    const held = carriedDone(chat.key);
    await carry(chat.key, { model, system: SYSTEM, tools, window: s.window, history: chat.history, usage: usageOf });
    // Its request comes as it's begun, not awaited.
    await settle();
    const begun = chat.summaries.length > before;
    if (!begun && held !== null && carriedDone(chat.key) !== null) stats.carriedOn++;
    // One done (or failed) at once is, before the next reply.
    for (let i = 0; i < 10_000 && begun && ["now", "fail"].includes(chat.summaries.at(-1).mode) && carriedDone(chat.key) === false; i++) await tick();
    await settle();
    if (process.env.DEBUG) console.log(`DEBUG ${where}: sizes ${run.sizes.join(" ")}; events ${run.events.map((e) => `${e.kind}@${e.k}`).join(" ")}; carried before ${held}, after ${carriedDone(chat.key)}, begun ${begun}; unmeasured ${run.compactions.unmeasured}; chunks ${[...run.chunks].filter((c) => ["abort", "error", "finish"].includes(c)).join(",")}; plan ${JSON.stringify({ ...plan, steps: plan.steps.length })}`);
    if (carriedDone(chat.key) === null) chat.held = null;
    else if (begun) chat.held = { mode: chat.summaries.at(-1).mode };
    const size = measuredSize(usageOf, back.after) ?? estimate(JSON.stringify(back.messages)) + estimate(SYSTEM) + estimate(JSON.stringify(Object.keys(tools)));
    if (s.window && size >= beginOf(s.window)) check(carriedDone(chat.key) !== null, `${where}: within reach as it ends, a summary's carried to the next reply (begun, or the one carried kept)`, { size });
    else if (s.window) check(!begun && carriedDone(chat.key) === null, `${where}: out of reach as it ends, none's carried`, { size });
  }
  return { run, message, normal };
}

/** The reply's chunks: where each compaction part comes (always between steps, as `k`, the step it's before), and the waits seen. */
async function watch(stream, run, where) {
  let starts = 0;
  let ends = 0;
  const seen = new Map();
  for await (const chunk of stream) {
    run.chunks.add(chunk.type);
    if (chunk.type === "start-step") starts++;
    if (chunk.type === "finish-step") ends++;
    if (chunk.type !== "data-compaction") continue;
    check(starts === ends, `${where}: a compaction's part comes between steps`, { starts, ends });
    const data = chunk.data ?? {};
    const was = seen.get(chunk.id);
    const kind = data.compacting ? "wait" : typeof data.summary === "string" ? (was === "begin" ? "swap" : "sync") : was === undefined ? "begin" : "clear";
    if (kind === "clear") check(was === "wait", `${where}: only Compacting is cleared`, was);
    seen.set(chunk.id, kind);
    run.events.push({ kind, k: ends, id: chunk.id });
    if (kind === "wait") for (const resolve of run.chat.waits.splice(0)) resolve();
  }
  run.steps = starts;
}

/**
 * Where its summaries were begun, gone on from, awaited or given up, against the rule, from the sizes the reply saw: at the
 * ceiling, gone on from the summary begun ahead (awaited, Compacting, if it isn't done), else compacted then (a failed one
 * given up); within reach of it, the reply past its first call, one begun, if none is; done as the reply ends, compacted there.
 */
function rule(run, s, where, stats, carried) {
  const cap = capOf(s.window);
  const begin = beginOf(s.window);
  const aheads = run.summaries.filter((r) => r.kind === "ahead");
  const steps = run.sizes.length - 1;
  let held = carried;
  let begun = 0;
  for (let k = 0; k <= steps; k++) {
    const kinds = run.events.filter((e) => e.k === k && e.kind !== "clear").map((e) => e.kind);
    // The summary carried to it, taken as its first call's prepared: its part placed before that.
    if (k === 0 && carried) {
      check(kinds.includes("begin"), `${where}: as it begins, the summary carried to it's taken`, { kinds });
      if (kinds.includes("begin")) kinds.splice(kinds.indexOf("begin"), 1);
      stats.taken++;
    }
    if (k === steps) {
      // As it ends: compacted there if its summary's done (one done at once is), else nothing.
      if (typeof held?.mode !== "object") check(kinds.join() === (held?.mode === "now" ? "end" : ""), `${where}: as it ends, ${held?.mode === "now" ? "compacted there" : "nothing"}`, { kinds, held });
      break;
    }
    const size = run.sizes[k];
    if (size >= cap) {
      // Gone on from, it may be compacted again at once (what's kept beside it still at the ceiling): Compacting, then made.
      const fitted = kinds.includes("swap") && kinds.join().endsWith("swap,wait,sync");
      if (fitted) stats.fit++;
      const core = (fitted ? kinds.slice(0, -2) : kinds).join();
      const expected = held ? { now: "swap", late: "wait,swap", fail: "wait,sync", "late-fail": "wait,wait,sync" }[held.mode] : "wait,sync";
      if (expected) check(core === expected, `${where}: at the ceiling (step ${k}, ${size}), ${expected}`, { kinds, size, held });
      else check(core === "swap" || core === "wait,swap", `${where}: at the ceiling (step ${k}, ${size}), gone on from its summary`, { kinds, held });
      held = null;
    } else if (k >= 1 && size >= begin && !held) {
      check(kinds.join() === "begin", `${where}: within reach (step ${k}, ${size}), one begun`, { kinds, size });
      held = aheads[begun++] ?? { mode: "now" };
    } else check(kinds.length === 0, `${where}: step ${k} (${size}), nothing`, { kinds, size, held: !!held });
  }
}

/** How often each way was gone, over all the replies. */
function count(run, outcomes, stats) {
  const kinds = run.events.map((e) => e.kind);
  const at = (kind) => new Set(run.events.filter((e) => e.kind === kind).map((e) => e.k));
  stats.begun += kinds.filter((k) => k === "begin").length;
  for (const swap of run.events.filter((e) => e.kind === "swap")) stats[run.events.some((e) => e.kind === "wait" && e.k === swap.k) ? "awaited" : "atOnce"]++;
  stats.ended += kinds.filter((k) => k === "end").length;
  stats.sync += kinds.filter((k) => k === "sync").length;
  stats.overflow += run.summaries.filter((r) => r.kind === "overflow").length;
  stats.givenUp += run.summaries.filter((r) => r.kind === "ahead" && r.aborted).length;
  stats.failed += run.summaries.filter((r) => r.kind === "ahead" && (r.mode === "fail" || r.mode === "late-fail")).length;
  stats.updated += run.summaries.filter((r) => r.kind === "ahead" && r.update).length;
  if (kinds.filter((k) => k === "swap").length >= 2) stats.twice++;
  for (const outcome of outcomes.filter((o) => o.type === "delivered")) {
    if (at("begin").has(outcome.stepNumber)) stats.steerBegin++;
    if (at("swap").has(outcome.stepNumber)) stats.steerSwap++;
    if (at("sync").has(outcome.stepNumber)) stats.steerSync++;
  }
}

let chats = 0;
/** A chat of about `tokens`, its messages marked, ending with the assistant's. */
function newChat(tokens) {
  const chat = { key: `chat-${++chats}`, history: [], known: [], lossy: new Set(), summaries: [], waits: [], carries: 0, held: null, n: { h: 0, u: 0, c: 0, a: 0, s: 0 } };
  for (let i = 0, total = 0; total < tokens || i % 2 === 1; i++, total += 1_520) {
    const mark = `«h${++chat.n.h}»`;
    const text = `${mark} ${filler(1_500)}`;
    chat.history.push(i % 2 === 0 ? { id: `h${chat.n.h}`, role: "user", parts: [{ type: "text", text }] } : { id: `h${chat.n.h}`, role: "assistant", parts: [{ type: "step-start" }, { type: "text", text, state: "done" }] });
    chat.known.push(mark);
  }
  return chat;
}

const grows = (n, size = 8_000) => Array.from({ length: n }, () => ({ grow: size }));
const SAY = { say: true };
const last = (r) => r.at(-1);
const kinds = (r, kind) => r.run.events.filter((e) => e.kind === kind).length;

/** One scenario for each way it can go. */
const SCENARIOS = [
  { name: "begun ahead, done by the ceiling: gone on from at once", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["now"] }], expect: (r) => kinds(r[0], "begin") === 1 && kinds(r[0], "swap") === 1 && kinds(r[0], "wait") === 0 },
  { name: "not done by the ceiling: awaited, Compacting showing", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["late"] }], expect: (r) => kinds(r[0], "wait") === 1 && kinds(r[0], "swap") === 1 && kinds(r[0], "clear") === 1 },
  { name: "failed: compacted at the ceiling instead", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["fail"] }], expect: (r) => kinds(r[0], "begin") === 1 && kinds(r[0], "sync") === 1 && kinds(r[0], "swap") === 0 },
  { name: "failed while awaited: compacted then", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["late-fail"] }], expect: (r) => kinds(r[0], "sync") === 1 && kinds(r[0], "swap") === 0 },
  { name: "done as the reply ends: compacted there, the next reply goes on from it", window: W, history: 124e3, replies: [{ steps: [...grows(4), SAY], summaries: ["now"] }, { steps: [SAY] }], expect: (r) => kinds(r[0], "end") === 1 && r[0].run.compactions.unmeasured && r[1].run.events.length === 0 },
  { name: "gone on from, then stopped before its next call: unmeasured, not measured as the chat it was", window: W, history: 124e3, carried: ["late"], replies: [{ steps: [...grows(8), SAY], summaries: ["now"], stop: 6 }, { steps: [SAY] }], expect: (r) => kinds(r[0], "swap") === 1 && r[0].run.compactions.unmeasured && r[0].run.events.at(-1)?.k === 6 && r[1].run.events.length === 0 && r.carried.length === 0 },
  { name: "still being written as the reply ends: stopped, nothing kept", window: W, history: 124e3, replies: [{ steps: [...grows(4), SAY], summaries: ["never"] }], expect: (r) => kinds(r[0], "begin") === 1 && r[0].run.summaries[0].aborted && kinds(r[0], "end") === 0 },
  { name: "the reply stopped while one's written: stopped with it", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["never"], stop: 5 }], expect: (r) => r[0].run.summaries[0]?.aborted && !r[0].normal },
  { name: "steering taken in as one's begun: kept after it", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["now"], steer: [2] }], expect: (r) => r[0].message.parts.some((p) => p.type === "data-compaction" && p.data?.kept === 1) },
  { name: "steering taken in as it's gone on from: after what's kept", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["now"], steer: [5] }] },
  { name: "steering taken in as it's compacted at once: kept after it", window: W, history: 132e3, replies: [{ steps: [{ grow: 40_000 }, SAY], steer: [0] }], expect: (r) => kinds(r[0], "sync") === 1 && r[0].message.parts.some((p) => p.type === "data-compaction" && p.data?.kept === 1) },
  { name: "a result too big to keep beside the summary: compacted again at once", window: W, history: 124e3, replies: [{ steps: [...grows(3), { grow: 160_000 }, SAY], summaries: ["now"] }], expect: (r) => kinds(r[0], "swap") === 1 && kinds(r[0], "sync") === 1 },
  { name: "a step from below to past the ceiling: compacted at once", window: W, history: 132e3, replies: [{ steps: [{ grow: 40_000 }, SAY] }], expect: (r) => kinds(r[0], "sync") === 1 && kinds(r[0], "begin") === 0 },
  { name: "twice in a reply, the second bringing the first up to date", window: W, history: 124e3, replies: [{ steps: [...grows(30), SAY], summaries: ["now", "now"] }], expect: (r) => kinds(r[0], "swap") === 2 && r[0].run.summaries[1]?.update },
  { name: "past the ceiling as the reply starts: compacted before its first call", window: W, history: 175e3, replies: [{ steps: [SAY] }], expect: (r) => kinds(r[0], "sync") === 1 && r[0].message.parts.some((p) => p.type === "data-compaction" && p.data?.kept === 1) },
  { name: "within reach, answered in one call: none begun", window: W, history: 150e3, replies: [{ steps: [SAY] }], expect: (r) => r[0].run.summaries.length === 0 },
  { name: "a window not known: compacted, as text, once a call's rejected as too long", window: null, limit: 100e3, history: 60e3, replies: [{ steps: [{ grow: 45_000 }, SAY] }], expect: (r) => r[0].run.summaries.length === 1 && r[0].run.summaries[0].kind === "overflow" },
  { name: "rejected as too long with one begun: that's stopped, the chat compacted as text", window: W, limit: 160e3, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["late"] }], expect: (r) => r[0].run.summaries.some((x) => x.kind === "overflow") && r[0].run.summaries.find((x) => x.kind === "ahead")?.aborted },
  { name: "the next reply goes on from what's saved, and begins its own", window: W, history: 124e3, replies: [{ steps: [...grows(8), SAY], summaries: ["now"] }, { steps: [...grows(20), SAY], summaries: ["now"] }], expect: (r) => kinds(r[1], "swap") === 1 && r[1].run.summaries[0]?.update },
  { name: "the compaction at the ceiling fails: the reply ends, Compacting cleared, nothing kept", window: W, history: 132e3, replies: [{ steps: [{ grow: 40_000 }, SAY], syncSummaries: ["fail"] }], expect: (r) => r[0].run.chunks.has("error") && !r[0].message.parts.some((p) => p.type === "data-compaction" && p.data?.compacting) },
  { name: "a window of 400k", window: 400e3, history: 270e3, replies: [{ steps: [...grows(12, 12_000), SAY], summaries: ["now"] }], expect: (r) => kinds(r[0], "swap") === 1 },
  { name: "a window of 100k: begun ahead, its summary's sent the chat as it is", window: 100e3, history: 62e3, replies: [{ steps: [...grows(8, 4_000), SAY], summaries: ["now"] }], expect: (r) => kinds(r[0], "swap") === 1 && !r[0].run.summaries[0]?.asText },
  { name: "answered without tools, within reach: the next reply takes the summary carried to it, compacted as it ends", window: W, history: 150e3, carried: ["now"], replies: [{ steps: [SAY] }, { steps: [SAY] }, { steps: [SAY] }], expect: (r) => r.carried.length === 1 && kinds(r[1], "begin") === 1 && kinds(r[1], "end") === 1 && r[1].message.parts[0]?.type === "data-compaction" && r[2].run.events.length === 0 },
  { name: "past the ceiling as the next reply starts: gone on from the summary carried to it, at once", window: W, history: 162e3, carried: ["now"], replies: [{ steps: [SAY] }, { ask: 12_000, steps: [SAY] }], expect: (r) => kinds(r[1], "swap") === 1 && kinds(r[1], "wait") === 0 },
  { name: "the summary carried not done when the next reply needs it: awaited, Compacting showing", window: W, history: 162e3, carried: ["late"], replies: [{ steps: [SAY] }, { ask: 12_000, steps: [SAY] }], expect: (r) => kinds(r[1], "wait") === 1 && kinds(r[1], "swap") === 1 },
  { name: "the summary carried failed: the next reply compacts as before", window: W, history: 162e3, carried: ["fail"], replies: [{ steps: [SAY] }, { ask: 12_000, steps: [SAY] }], expect: (r) => kinds(r[1], "begin") === 0 && kinds(r[1], "sync") === 1 },
  { name: "the summary carried fails while awaited: compacted then", window: W, history: 162e3, carried: ["late-fail"], replies: [{ steps: [SAY] }, { ask: 12_000, steps: [SAY] }], expect: (r) => kinds(r[1], "sync") === 1 && kinds(r[1], "swap") === 0 },
  { name: "a quick back-and-forth: one summary, carried on until a reply needs it", window: W, history: 150e3, carried: ["late"], replies: [{ steps: [SAY] }, { steps: [SAY] }, { steps: [SAY] }, { ask: 25_000, steps: [SAY] }], expect: (r) => r.carried.length === 1 && kinds(r[3], "wait") === 1 && kinds(r[3], "swap") === 1 },
  { name: "a reply stopped: the summary's carried on to the next", window: W, history: 150e3, carried: ["late"], replies: [{ steps: [SAY] }, { steps: [SAY], stop: 0 }, { ask: 25_000, steps: [SAY] }], expect: (r) => r.carried.length === 1 && kinds(r[2], "swap") === 1 },
  { name: "a reply at work takes the summary carried to it and goes on from it at the ceiling", window: W, history: 150e3, carried: ["now"], replies: [{ steps: [SAY] }, { steps: [...grows(4), SAY] }], expect: (r) => kinds(r[1], "begin") === 1 && kinds(r[1], "swap") === 1 && r[1].run.summaries.length === 0 },
  { name: "rejected as too long holding the summary carried: that's given up, the chat compacted as text", window: W, limit: 160e3, history: 150e3, carried: ["late"], replies: [{ steps: [SAY] }, { steps: [{ grow: 12_000 }, SAY] }], expect: (r) => r.carried[0]?.aborted && r[1].run.summaries.some((x) => x.kind === "overflow") },
];

/** Scenarios made at random from `seed`: their windows, chats, steps, summaries' modes, steering and stopping. */
function randomScenarios(count, seed) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const modes = ["now", "now", "now", "late", "late", "fail", "late-fail", { after: 2 }, { after: 4 }];
  return Array.from({ length: count }, (_, i) => {
    const known = random() < 0.9;
    const window = known ? pick([W, W, W, 100e3, 400e3]) : null;
    const limit = known ? (random() < 0.15 ? window * 0.8 : window) : 100e3;
    const scale = (window ?? 100e3) / 100e3;
    const replies = Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
      const steps = random() < 0.35 ? [] : Array.from({ length: Math.floor(random() * 15) }, () => ({ grow: Math.round(scale * pick([500, 2_000, 4_000, 4_000, 8_000, 8_000, 12_000, 30_000])) }));
      if (random() < 0.05) steps.splice(Math.floor(random() * steps.length), 0, { grow: Math.round(scale * 70_000) });
      return {
        ...(random() < 0.25 && { ask: Math.round(scale * pick([2_000, 5_000, 12_000, 25_000])) }),
        steps: [...steps, SAY],
        summaries: [pick(modes), pick(modes), pick(modes)],
        steer: steps.flatMap((_, k) => (random() < 0.2 ? [k] : [])),
        ...(random() < 0.1 && { stop: Math.floor(random() * (steps.length + 1)) }),
      };
    });
    const carried = Array.from({ length: 4 }, () => pick(["now", "now", "late", "late", "fail", "late-fail"]));
    return { name: `random ${i + 1} (seed ${seed})`, window, limit, history: Math.round((40e3 + random() * 55e3) * scale), replies: [...replies, ...(random() < 0.4 ? [{ steps: [SAY] }, { steps: [SAY] }] : [])], carried };
  });
}

(async () => {
  const ai = await import("ai");
  const { MockLanguageModelV4 } = await import("ai/test");
  const stats = { begun: 0, atOnce: 0, awaited: 0, ended: 0, sync: 0, overflow: 0, givenUp: 0, failed: 0, updated: 0, twice: 0, fit: 0, steerBegin: 0, steerSwap: 0, steerSync: 0, carried: 0, taken: 0, carriedOn: 0, carriedGivenUp: 0 };
  const run = async (s) => {
    const chat = newChat(s.history);
    const results = [];
    const before = failures;
    for (const [i, plan] of s.replies.entries()) results.push(await reply(chat, plan, s, ai, MockLanguageModelV4, stats, `${s.name}, reply ${i + 1}`));
    const going = chat.summaries.filter((r) => !r.settled);
    check(going.length <= (carriedDone(chat.key) === false ? 1 : 0), `${s.name}: no carried summary's request outlives being carried`, chat.summaries);
    stats.carried += chat.summaries.length;
    stats.carriedGivenUp += chat.summaries.filter((r) => r.aborted).length;
    results.carried = chat.summaries;
    if (s.expect) check(s.expect(results), `${s.name}: as the scenario says`, results.map((r) => ({ events: r.run.events.map((e) => `${e.kind}@${e.k}`), sizes: r.run.sizes, summaries: r.run.summaries.map((x) => ({ kind: x.kind, mode: x.mode, aborted: x.aborted })) })));
    return failures === before;
  };
  for (const s of SCENARIOS) console.log(`${(await run(s)) ? "ok  " : "FAIL"} ${s.name}`);
  let passed = 0;
  const random = randomScenarios(COUNT, SEED);
  for (const s of process.env.ONLY ? [random[Number(process.env.ONLY) - 1]] : random) if (await run(s)) passed++;
  console.log(`${passed === random.length ? "ok  " : "FAIL"} ${passed} of ${random.length} random scenarios (seed ${SEED})`);
  console.log(`ways gone: ${JSON.stringify(stats)}`);
  for (const [way, times] of Object.entries(stats)) check(times > 0, `each way's gone at least once: ${way}`);
  console.log(`${checks} checks`);
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
