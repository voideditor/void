// Spec mode's items' states, read from the chat (src/shared/specState.ts, as built): every way the
// user's messages ([text n] …, [keep going]; an earlier version's [revoke n] and [done n]) and the agent's tools (item_status,
// tell_user, ask_user_options, ask_user_text, ask_user_env_var) can follow each other, in a saved chat
// and in a reply going that took messages in between its steps; what waits on the user about each item (only what it
// asks: a note is past as it's shown) and what's past (its followups); what a message's mark shows; what a chat's last reply
// ended waiting for; and
// whether the last reply was cut short. No app: the module itself. Usage: node e2e/spec-state.js
const path = require("node:path");
const { interrupted, logOf, open, shownState, specOf, waitingFor } = require(path.join(__dirname, "..", "dist", "shared", "specState.js"));
const { callText, sentText, userCall } = require(path.join(__dirname, "..", "dist", "shared", "spec.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let n = 0;
const user = (text) => ({ id: `u${++n}`, role: "user", parts: [{ type: "text", text }] });
const reply = (...parts) => ({ id: `a${++n}`, role: "assistant", parts });
const text = (t) => ({ type: "text", text: t });
const call = (name, input, extra = {}) => ({ type: `tool-${name}`, toolCallId: `c${++n}`, state: "output-available", input, output: "Shown to the user.", ...extra });
const status = (id, s) => call("item_status", { id, status: s });
const tell = (id, t) => call("tell_user", { id, text: t });
const ask = (id, question = "Which one?") => call("ask_user_options", { id, questions: [{ question, header: "Pick", options: [{ label: "A" }, { label: "B" }] }] }, { output: { asked: true } });
const wait = (id, awaiting = "Review it") => call("ask_user_text", { id, awaiting, message: "Look over the plan." }, { output: { shown: true } });
const secret = (id, name = "API_KEY") => call("ask_user_env_var", { id, name, reason: "The API needs it." }, { output: { name, set: true } });
const bash = (command = "true") => call("bash", { command }, { output: { exitCode: 0, output: "" } });
/** A reply its agent ended, as the chat as saved has it (savedLog): `finished` in its metadata. */
const ended = (m) => ({ ...m, metadata: { finished: true } });

/** A followup as the checks have it: its kind. */
const kind = (f) => f.kind;
/** Each item as "number:state", then what waits on the user about it after a "!", and its followups in brackets. */
const items = (log, replying = false) =>
  specOf(log, replying).map((i) => `${i.id ?? "-"}:${i.state}${i.awaiting.length ? `!${i.awaiting.map(kind).join("+")}` : ""}${i.followups.length ? `(${i.followups.map(kind).join(",")})` : ""}`);
/** Checks the items after `log`, with no reply going, and (if given) with one going. */
const expect = (what, log, idle, going) => {
  const got = items(log);
  check(same(got, idle), what, got);
  if (going) {
    const live = items(log, true);
    check(same(live, going), `${what}, with a reply going`, live);
  }
};

// ---- an item, and the agent saying what it's doing with it
expect("a new item is in line", [user("[text 1] Add a page")], ["1:queued"], ["1:queued"]);
expect("in progress while a reply's going, stopped once none is", [user("[text 1] a"), reply(status(1, "in_progress"), bash())], ["1:stopped"], ["1:in_progress"]);
expect("done is done, with a reply going or not", [user("[text 1] a"), reply(status(1, "in_progress"), status(1, "done"))], ["1:done"], ["1:done"]);
expect(
  "two items: the first done, the second in progress",
  [user("[text 1] a"), user("[text 2] b"), reply(status(1, "in_progress"), status(1, "done"), status(2, "in_progress"), bash())],
  ["1:done", "2:stopped"],
  ["1:done", "2:in_progress"],
);
expect("an item the agent never said it's on stays in line", [user("[text 1] a"), reply(bash(), text("Did it"))], ["1:queued"], ["1:queued"]);
expect("done without saying it was on it: done", [user("[text 1] a"), reply(status(1, "done"))], ["1:done"]);
expect("as an earlier version said them: working is in progress, irrelevant is done", [user("[1] a"), user("[2] b"), reply(status(1, "in_progress"), status(2, "irrelevant"))], ["1:stopped", "2:done"], ["1:in_progress", "2:done"]);

// ---- going on once stopped, and pausing or resuming one, from when items could be: none an item, and no item changed
expect("[keep going]: not an item, and the items as they were", [user("[text 1] a"), reply(status(1, "in_progress"), bash()), user("[keep going]")], ["1:stopped"], ["1:in_progress"]);
expect("[pause 1] and [resume 1], from before: nothing now", [user("[text 1] a"), user("[pause 1]"), user("[resume 1]"), user("[pause 1]")], ["1:queued"], ["1:queued"]);
expect("an action on an item there isn't changes nothing", [user("[text 1] a"), user("[revoke 9]"), user("[done 9]")], ["1:queued"]);

// ---- revoking
expect("[revoke 1]: revoked", [user("[text 1] a"), user("[revoke 1]")], ["1:revoked"], ["1:revoked"]);
expect("revoking a done item: revoked too", [user("[text 1] a"), reply(status(1, "done")), user("[revoke 1]")], ["1:revoked"]);
expect("taken back ([unrevoke 1]): as it was, done", [user("[text 1] a"), reply(status(1, "done")), user("[revoke 1]"), user("[unrevoke 1]")], ["1:done"]);
expect("one in line, revoked and taken back: in line", [user("[text 1] a"), user("[revoke 1]"), user("[unrevoke 1]")], ["1:queued"], ["1:queued"]);
expect("taking back one that isn't revoked changes nothing", [user("[text 1] a"), reply(status(1, "done")), user("[unrevoke 1]")], ["1:done"]);
expect("what waited, revoked, stays past once taken back", [user("[text 1] a"), reply(tell(1, "FYI")), user("[revoke 1]"), user("[unrevoke 1]")], ["1:queued(note)"]);
expect("the agent on or finishing a revoked item doesn't bring it back", [user("[text 1] a"), user("[revoke 1]"), reply(status(1, "in_progress"), status(1, "done"))], ["1:revoked"], ["1:revoked"]);
expect("revoked while it waits on the user: what it asked is past, and waits no more", [user("[text 1] a"), reply(ask(1)), user("[revoke 1]")], ["1:revoked(options)"]);
expect("what the agent says about a revoked item doesn't show under it", [user("[text 1] a"), user("[revoke 1]"), reply(tell(1, "Note"), ask(1))], ["1:revoked"]);

// ---- what the agent puts to the user about an item waits on them, several at once, and done or not
expect("questions: they wait on the user", [user("[text 1] a"), reply(status(1, "in_progress"), ask(1))], ["1:stopped!options"], ["1:in_progress!options"]);
expect("what it needs from them: it waits on the user", [user("[text 1] a"), reply(wait(1))], ["1:queued!ask"]);
expect("a note: past as it's shown, waiting on no one, and the item's state stays", [user("[text 1] a"), reply(status(1, "in_progress"), tell(1, "FYI"))], ["1:stopped(note)"], ["1:in_progress(note)"]);
expect("done, with a note and questions at once: done, the questions waiting on the user, the note past", [user("[text 1] a"), reply(status(1, "done"), tell(1, "Did it"), ask(1))], ["1:done!options(note)"], ["1:done!options(note)"]);
expect("questions after it's done don't go: they wait", [user("[text 1] a"), reply(status(1, "done"), wait(1))], ["1:done!ask"]);
expect("two notes, questions and a wait: the notes past, in order; the questions and the wait waiting, in order", [user("[text 1] a"), reply(tell(1, "One"), ask(1), wait(1), tell(1, "Two"))], ["1:queued!options+ask(note,note)"]);
expect("on two items at once: each its own", [user("[text 1] a"), user("[text 2] b"), reply(tell(1, "One"), ask(2), status(1, "done"))], ["1:done(note)", "2:queued!options"]);
expect("a wait that failed (its input wrong) shows nothing, nor waits", [user("[text 1] a"), reply(status(1, "in_progress"), call("ask_user_text", { id: 1, awaiting: "Pick host and next step" }, { state: "output-error", output: undefined, errorText: "Say what you're waiting for in 1 to 4 words." }))], ["1:stopped"], ["1:in_progress"]);
expect("nor do questions that failed", [user("[text 1] a"), reply(call("ask_user_options", { id: 1, questions: [] }, { state: "output-error", output: undefined, errorText: "Invalid input" }))], ["1:queued"]);
expect("what the agent says about an item there isn't shows under none", [user("[text 1] a"), reply(tell(9, "x"), ask(9), status(9, "done"))], ["1:queued"]);
expect("as an earlier version named them: ask_user and wait_for_user", [user("[1] a"), reply(call("ask_user", { id: 1, questions: [{ question: "Q?", header: "Q", options: [{ label: "A" }, { label: "B" }] }] }, { output: { asked: true } }), call("wait_for_user", { id: 1, awaiting: "Look" }, { output: { shown: true } }))], ["1:queued!options+ask"]);
expect("a secret asked for, once given: past", [user("[text 1] a"), reply(secret(1), status(1, "done"))], ["1:done(secret)"]);

// ---- more text about an item: a reply to what waits on the user, which waits no more; or more for it; either way, open again
expect("questions answered: open again, the questions and the answer past", [user("[text 1] a"), reply(ask(1)), user("[text 1] Which one? A")], ["1:queued(options,reply)"]);
{
  const question = ask(1, "Use this plan?");
  question.input.layout = "actions";
  const log = JSON.parse(JSON.stringify([user("[text 1] a"), reply(question)]));
  const [pending] = specOf(log, false);
  check(pending.awaiting[0]?.layout === "actions", "an action question keeps its layout after reopening the spec", pending);
  const [answered] = specOf([...log, user("[text 1] Use this plan? A")], false);
  check(
    !answered.awaiting.length && answered.followups[0]?.layout === "actions" && same(answered.followups[1]?.answers, ["A"]),
    "answering an action question preserves its layout and settles it like any other question",
    answered,
  );
  const [ordinary] = specOf([user("[text 1] a"), reply(ask(1))], false);
  check(ordinary.awaiting[0]?.layout === undefined, "older two-option questions keep the default layout", ordinary);
}
{
  const [one] = specOf([user("[text 1] a"), reply(call("ask_user_options", { id: 1, questions: [{ question: "Which host?", header: "Host", options: [{ label: "Fly" }, { label: "Render" }] }, { question: "Which region?", header: "Region", options: [{ label: "EU" }, { label: "US" }] }] }, { output: { asked: true } })), user("[text 1] Which host? Fly\nWhich region? EU")], false);
  check(one.followups.at(-1)?.text === "Fly\nEU", "an answer shows alone under its questions, not after them again", one.followups);
  const questions = ["Which host?", "Which region?"].map((question) => ({ question }));
  const [multi] = specOf([user("[text 1] a"), reply(call("ask_user_options", { id: 1, questions })), user("[text 1] Which host? Fly\nKeep Render as backup\nWhich region? EU\nPrefer Paris")], false);
  check(same(multi.followups.at(-1)?.answers, ["Fly\nKeep Render as backup", "EU\nPrefer Paris"]), "each multiline answer stays with its question", multi.followups);
  const batch = [...questions, { question: "Which size?" }, { question: "Notes?" }];
  const response = "[text 1] Which host? [skipped]\nWhich region? EU\nPrefer Paris\nWhich size? [skipped]\nNotes? Skipped.";
  const [partial] = specOf([user("[text 1] a"), reply(call("ask_user_options", { id: 1, questions: batch })), user(response)], false);
  check(
    !partial.awaiting.length && same(partial.followups.at(-1)?.answers, ["[skipped]", "EU\nPrefer Paris", "[skipped]", "Skipped."]),
    "skipping individual questions keeps multiline and literal answers in their original positions",
    partial.followups,
  );
}
expect("a note replied to: open again, both past", [user("[text 1] a"), reply(tell(1, "FYI")), user("[text 1] Thanks")], ["1:queued(note,reply)"]);
expect("one reply answers all that waits about it", [user("[text 1] a"), reply(tell(1, "Did it"), ask(1), wait(1)), user("[text 1] A, and looks good")], ["1:queued(note,options,ask,reply)"]);
expect("more for a done item, nothing waiting: open again", [user("[text 1] a"), reply(status(1, "done")), user("[text 1] And a dark mode")], ["1:queued(reply)"], ["1:queued(reply)"]);
expect("more, then done again: done", [user("[text 1] a"), reply(status(1, "done")), user("[text 1] more"), reply(status(1, "in_progress"), status(1, "done"))], ["1:done(reply)"]);
expect("more, then a reply that doesn't say it's done: not done", [user("[text 1] a"), reply(status(1, "done")), user("[text 1] more"), reply(status(1, "in_progress"), bash())], ["1:stopped(reply)"], ["1:in_progress(reply)"]);
expect("revoked, then more about it: open again", [user("[text 1] a"), user("[revoke 1]"), user("[text 1] Do it after all")], ["1:queued(reply)"]);
expect("as an earlier version had them: [add to 1] and [response 1], more about item 1", [user("[1] a"), reply(ask(1)), user("[response 1] A"), user("[add to 1] more")], ["1:queued(options,reply,reply)"]);
{
  const [one, two] = specOf([user("[text 1] Add a page"), user("[text 2] b"), user("[text 1] With a dark mode")], false);
  check(one.text === "Add a page" && same(one.followups.map((f) => f.text), ["With a dark mode"]) && two.text === "b", "an item's words are its first text's; more about it is a followup", { one, two });
}
{
  // Files sent with an item's message: its, shown over it (FileCards); none for one sent without; a message's from before numbers too.
  const png = { type: "file", mediaType: "image/png", filename: "shot.png", url: "data:image/png;base64,AAAA" };
  const notes = { type: "file", mediaType: "text/plain", filename: "notes.txt", url: "data:text/plain;base64,aGk=" };
  const withFiles = (text, ...files) => ({ ...user(text), parts: [...files, { type: "text", text }] });
  const [one, two, old] = specOf([withFiles("[text 1] Like this", png, notes), user("[text 2] b"), withFiles("Before numbers", png)], false);
  check(
    same(one.files.map((f) => f.filename), ["shot.png", "notes.txt"]) && one.files[0].url === png.url && same(two.files, []) && same(old.files.map((f) => f.filename), ["shot.png"]),
    "an item's files are its message's, as sent; none for one sent with none",
    { one: one.files, two: two.files, old: old.files },
  );
}

// ---- [done n] (an earlier version's): the item done; what the agent asked still waits
expect("a note marked done: done, the note past (its ⓘ as it was)", [user("[text 1] a"), reply(status(1, "in_progress"), tell(1, "Did it")), user("[done 1]")], ["1:done(note)"], ["1:done(note)"]);
expect("with questions waiting too: done, the questions still waiting", [user("[text 1] a"), reply(tell(1, "Did it"), ask(1)), user("[done 1]")], ["1:done!options(note)"]);
expect("marked done, then the agent back on it: in progress", [user("[text 1] a"), reply(tell(1, "Did it")), user("[done 1]"), reply(status(1, "in_progress"))], ["1:stopped(note)"], ["1:in_progress(note)"]);
expect("a revoked item marked done: still revoked", [user("[text 1] a"), user("[revoke 1]"), user("[done 1]")], ["1:revoked"]);
expect("marked not done: open again, for the agent to finish", [user("[text 1] a"), reply(status(1, "done")), user("[undone 1]")], ["1:queued"], ["1:queued"]);
expect("marked done by them, then not: open again", [user("[text 1] a"), reply(tell(1, "Did it")), user("[done 1]"), user("[undone 1]")], ["1:queued(note)"]);
expect("marked not done though it wasn't done: as it was", [user("[text 1] a"), reply(status(1, "in_progress"), bash()), user("[undone 1]")], ["1:stopped"], ["1:in_progress"]);
expect("a revoked item marked not done: still revoked", [user("[text 1] a"), user("[revoke 1]"), user("[undone 1]")], ["1:revoked"]);

// ---- items with no number (messages from before every message was numbered)
expect("a message from before, not yet replied to", [user("Plan the app")], ["-:stopped"]);
expect("replied to: done", [user("Plan the app"), reply(text("Here's a plan."))], ["-:done"]);
expect("[question] …, from before: an item with no number, its words past the header", [user("[question] How?"), reply(text("So."))], ["-:done"]);
check(specOf([user("[question] How?")], false)[0].text === "How?", "with its words past the header");
expect("several sent before a reply, an item among them: it reads them all, done with each", [user("Plan the app"), user("[1] a"), user("And the docs"), reply(text("Here's a plan."))], ["-:done", "1:queued", "-:done"]);
expect("a reply that waits on the user: what it needs waits", [user("Plan it"), reply(call("wait_for_user", { awaiting: "Pick a name" }, { output: { shown: true } }))], ["-:stopped!ask"]);
expect("replied to with [response] …: in line, both past", [user("Plan it"), reply(call("wait_for_user", { awaiting: "Pick a name" }, { output: { shown: true } })), user("[response] Foo")], ["-:queued(ask,reply)"]);
expect("and once the reply to that is read: done with it", [user("Plan it"), reply(call("wait_for_user", { awaiting: "Pick a name" }, { output: { shown: true } })), user("[response] Foo"), reply(text("Foo it is."))], ["-:done(ask,reply)"]);
expect("the chat going on past one that waited: it no longer waits", [user("One"), reply(call("wait_for_user", { awaiting: "Look" }, { output: { shown: true } })), user("Two")], ["-:done(ask)", "-:stopped"]);
expect("then numbered items: their own states", [user("Plan it"), reply(text("Ok.")), user("[text 1] a"), user("[revoke 1]")], ["-:done", "1:revoked"]);

// ---- what's sent: every message numbered after the last item, or as typed with a number; actions on items there
check(
  sentText("How?", [{ role: "user", text: "[text 1] a" }]) === "[text 2] How?" &&
    sentText("[question] Old style?", [{ role: "user", text: "[text 1] a" }]) === "[text 2] Old style?" &&
    sentText("[text 2] Numbered already", [{ role: "user", text: "[text 1] a" }]) === "[text 2] Numbered already" &&
    sentText("[text 1] More", [{ role: "user", text: "[text 1] a" }]) === "[text 1] More" &&
    sentText("[1] Old style", [{ role: "user", text: "[1] a" }]) === "[text 1] Old style" &&
    sentText("[add to 1] x", [{ role: "user", text: "[1] a" }]) === "[text 1] x" &&
    sentText("[response 1] ok", [{ role: "user", text: "[1] a" }]) === "[text 1] ok" &&
    sentText("[revoke 1]", [{ role: "user", text: "[text 1] a" }]) === "[revoke 1]" &&
    sentText("[done 1]", [{ role: "user", text: "[text 1] a" }]) === "[done 1]" &&
    sentText("[unrevoke 1]", [{ role: "user", text: "[text 1] a" }]) === "[unrevoke 1]" &&
    sentText("[keep going]", [{ role: "user", text: "[text 1] a" }]) === "[keep going]" &&
    sentText("[response] Foo", [{ role: "user", text: "Plan it" }]) === "[response] Foo",
  "a message is numbered after the last item, or keeps its number (more about that item, or a new one by it), as an earlier version's are too; actions on items and [keep going] go as typed",
);
let threw = null;
try {
  sentText("[done 9]", [{ role: "user", text: "[text 1] a" }]);
} catch (err) {
  threw = err.message;
}
check(threw === "There's no item 9.", "an action on an item there isn't isn't sent", threw);
check(
  same(userCall("[text 3] Hi"), { name: "text", id: 3, text: "Hi" }) &&
    same(userCall("[text 3]"), { name: "text", id: 3, text: "" }) &&
    same(userCall("[done 3]"), { name: "done", id: 3 }) &&
    same(userCall('[response "How?"] Why'), { name: "reply", text: "Why" }) &&
    callText({ name: "text", id: 3, text: "Hi" }) === "[text 3] Hi" &&
    callText({ name: "done", id: 3 }) === "[done 3]",
  "each call reads back as written",
);

// ---- a reply going, with what the user sent while it ran
const thread = (...messages) => ({ messages: messages.map((m) => ({ id: m.id, role: m.role, text: m.role === "user" ? m.parts[0].text : "", parts: m.parts, createdAt: 0 })) });
{
  const one = user("[text 1] a");
  const two = user("[text 2] b");
  // Taken in between its steps: where the reply has it. What it did after that is after it.
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "in_progress"), bash(), { type: "steering-message", id: two.id }, status(1, "in_progress"), bash()] };
  const log = logOf(thread(one, two), live);
  check(same(log.map((m) => (m.role === "user" ? m.parts[0].text : `reply:${m.parts.length}`)), ["[text 1] a", "reply:2", "[text 2] b", "reply:2"]), "a message the reply took in is where it took it in", log.map((m) => (m.role === "user" ? m.parts[0].text : `reply:${m.parts.length}`)));
  check(same(items(log, true), ["1:in_progress", "2:queued"]), "an item added while the reply's on another, and it carries on: that one still worked on, the new one in line", items(log, true));
}
{
  const one = user("[text 1] a");
  const revoke = user("[revoke 1]");
  const two = user("[text 2] b");
  // Not taken in yet: after the reply, in the order sent.
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "in_progress"), bash()] };
  const log = logOf(thread(one, revoke, two), live);
  check(same(log.map((m) => m.role), ["user", "assistant", "user", "user"]) && same(items(log, true), ["1:revoked", "2:queued"]), "revoked and another added while a reply runs, neither taken in yet: revoked, and in line", items(log, true));
}
{
  const one = user("[text 1] a");
  const more = user("[text 1] more");
  const going = user("[keep going]");
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "in_progress"), { type: "steering-message", id: more.id }, text("Adding that."), { type: "steering-message", id: going.id }, status(1, "in_progress")] };
  const log = logOf(thread(one, more, going), live);
  check(same(items(log, true), ["1:in_progress(reply)"]), "both taken in, and the agent back on it: in progress", items(log, true));
}
{
  const one = user("[text 1] a");
  const more = user("[text 1] More");
  // Said done, then replied about between its steps: open again as the reply goes on, until it says it's done again.
  const live = (...after) => ({ id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "in_progress"), tell(1, "Done it"), status(1, "done"), { type: "steering-message", id: more.id }, bash(), ...after] });
  const reopened = items(logOf(thread(one, more), live()), true);
  const again = items(logOf(thread(one, more), live(status(1, "done"))), true);
  check(same(reopened, ["1:queued(note,reply)"]) && same(again, ["1:done(note,reply)"]), "done, then replied about while the reply runs: open again, until the agent says it's done again", { reopened, again });
}
{
  // Saved in pieces once it ended: the chat as saved.
  const one = user("[text 1] a");
  const saved = thread(one, { id: "live-0", role: "assistant", parts: [status(1, "done")] });
  const log = logOf(saved, { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "in_progress")] });
  check(same(items(log), ["1:done"]), "a reply saved already is read as saved, not as it streamed", items(log));
}

// ---- what a message's mark shows: waiting on the user (an orange dot) over done, else tied to whether a reply's going, and with
// none, to how the last turn ended; a note on it waits on no one
{
  const log = [user("[text 1] a"), user("[text 2] b"), user("[text 3] c"), user("[text 4] d"), user("[text 5] e"), user("[revoke 5]"), reply(status(2, "done"), status(3, "done"), tell(3, "Did it"), ask(4))];
  const looks = (replying) => specOf(log, replying).map((i) => shownState(i, { replying }));
  check(
    same(looks(true), ["in_progress", "done", "done", "awaiting", "revoked"]) && same(looks(false), ["paused", "done", "done", "awaiting", "revoked"]),
    "in line: in progress while a reply's going, paused while none is; done, a note on it or not; waiting on the user; revoked",
    { going: looks(true), idle: looks(false) },
  );
  const [first] = specOf(log, false);
  check(shownState(first, { replying: false }, true) === "awaiting", "and one whose reply waits on them for a secret: waiting on them");
  // A turn its agent ended (its reply finished) settles what it left open: done, as every turn ends with each message done,
  // waiting on the user, or with an agent; a mark going on, done all the same as the next reply goes.
  const settled = [...log.slice(0, -1), ended(log.at(-1))];
  const marks = (replying) => specOf(settled, replying).map((i) => shownState(i, { replying }));
  check(
    same(marks(false), ["done", "done", "done", "awaiting", "revoked"]) && same(marks(true), ["done", "done", "done", "awaiting", "revoked"]) && same(items(settled), ["1:done", "2:done", "3:done(note)", "4:queued!options", "5:revoked"]),
    "once a turn's ended as its agent ended it, what it left open is done, and stays so as the next reply goes; waiting on the user and revoked as they were",
    { idle: marks(false), going: marks(true), items: items(settled) },
  );
  const told = (finished) => specOf([user("[text 1] hi"), (finished ? ended : (m) => m)(reply(status(1, "in_progress"), tell(1, "Hi! What should we build?")))], false);
  check(
    same(told(true).map((i) => i.state), ["done"]) && shownState(told(true)[0], { replying: false }) === "done" && same(told(false).map((i) => i.state), ["stopped"]) && shownState(told(false)[0], { replying: false }) === "paused",
    "a message answered with a note alone, left in progress: done once the turn's ended as its agent ended it, paused once cut short",
    [told(true).map((i) => i.state), told(false).map((i) => i.state)],
  );
  check(same(items([user("[text 1] a"), ended(reply(bash())), user("[text 1] more")]), ["1:queued(reply)"]), "more about it once it's settled: open again, as any done message is");
}

// ---- a message handed to an agent (start_agent's items; start_background_agent's, message_agent's; the newest's): with it till
// its report or line is in the chat (not its message as it works), in progress while it's at work (replying, or owing the chat
// its report), after the chat's turn's over too, never paused; not settled by a turn its agent ended while it's with it; done
// and dropped over it; its agent at work no more with it still (its parent stopped or killed it), paused; and its report in, as
// any other message
{
  // Its call, its agent's chat's ID in its output, as the tools give it; the agent's report and line as agent/agents.ts writes them.
  const handed = (name, items, id) => call(name, { title: "Do it", prompt: "Do it", items }, { output: name === "message_agent" ? { sent: true, id } : { agent: "Do it", id } });
  const report = (id, how = "finished") => user(`[agent report] Do it ${how}\n\n- Chat: [Do it](void-desktop://chat/${id})\n\nIts final message:\n\n> Done.`);
  const log = (...after) => [user("[text 1] a"), user("[text 2] b"), ended(reply(status(1, "in_progress"), handed("start_agent", [1], "agent-1"), tell(2, "Hi"))), ...after];
  const one = (...after) => specOf(log(...after), false);
  const at = (item, working) => shownState(item, { replying: false, working: new Set(working) });
  const [first, second] = one();
  check(
    same(items(log()), ["1:stopped", "2:done(note)"]) && first.agent === "agent-1" && second.agent === null && at(first, ["agent-1"]) === "in_progress" && at(first, []) === "paused" && at(second, ["agent-1"]) === "done",
    "handed to an agent, the turn over: with it, in progress while it's at work (else paused), not settled; another left open, done all the same",
    { items: items(log()), first: [first.agent, at(first, ["agent-1"]), at(first, [])], second: [second.agent, at(second, ["agent-1"])] },
  );
  const says = one(user("[agent report] Do it says\n\n- Chat: [Do it](void-desktop://chat/agent-1)\n\nIts message:\n\n> Which way?"))[0];
  const back = one(report("agent-1"))[0];
  const replied = one(report("agent-1"), ended(reply(text("Merged it."))))[0];
  const stopped = one(report("agent-1", "was stopped by the user"))[0];
  check(
    says.agent === "agent-1" && back.agent === null && at(back, ["agent-1"]) === "paused" && replied.state === "done" && stopped.agent === null && at(stopped, []) === "paused",
    "its message as it works: still with it; its report in: with it no more, settled by the turn that replies to it; its line (stopped by the user): with it no more, paused",
    { says: says.agent, back: [back.agent, at(back, ["agent-1"])], replied: replied.state, stopped: [stopped.agent, at(stopped, [])] },
  );
  const again = one(user("[text 1] more"), ended(reply(handed("start_agent", [1], "agent-2"))))[0];
  check(again.agent === "agent-2" && at(again, ["agent-1"]) === "paused" && at(again, ["agent-2"]) === "in_progress", "handed to two agents in turn: the newest's", { agent: again.agent });
  const [marked] = one(reply(status(1, "done")));
  const [dropped] = one(user("[revoke 1]"));
  check(at(marked, ["agent-1"]) === "done" && at(dropped, ["agent-1"]) === "revoked", "marked done, or dropped, while its agent works: done, or dropped", [at(marked, ["agent-1"]), at(dropped, ["agent-1"])]);
  const more = one(ended(reply(handed("message_agent", [2], "agent-1"))))[1];
  const background = specOf([user("[text 1] a"), ended(reply(handed("start_background_agent", [1], "bg-1"))), user("[agent report] Background agent Do it finished\n\n- Id: bg-1")], false)[0];
  const [cut] = specOf([user("[text 1] a"), reply(call("start_agent", { title: "Do it", prompt: "Do it", items: [1] }, { state: "input-available", output: undefined }))], true);
  check(
    more.agent === "agent-1" && more.state === "done" && background.agent === null && cut.agent === null,
    "handed by message_agent and start_background_agent too (a background agent's report by its ID); not by a call not answered yet; done over a hand-off after",
    { more: [more.agent, more.state], background: background.agent, cut: cut.agent },
  );
}

// ---- what a chat's last reply ended waiting for (ask_user_text naming no item, as chat mode's), until something's said
{
  const chatWait = call("ask_user_text", { awaiting: "Review it" }, { output: { shown: true } });
  check(
    same(waitingFor([user("[text 1] a"), reply(bash(), chatWait)]), { key: chatWait.toolCallId, what: "Review it" }) &&
      waitingFor([user("[text 1] a"), reply(chatWait), user("[text 2] ok")]) === null &&
      waitingFor([user("[text 1] a"), reply(wait(1))]) === null &&
      waitingFor([user("[text 1] a"), reply(bash())]) === null,
    "a chat's last reply ended waiting for the user: what for, until they say something; a spec's names its item instead",
  );
}

// ---- what's left to do, as the main process reads it
const left = (log) => specOf(log, false).filter(open).map((i) => i.id);
check(
  same(left([user("[text 1] a"), user("[text 2] b"), user("[text 3] c"), user("[text 4] d"), user("[revoke 2]"), reply(status(1, "done"), ask(3), wait(4))]), []),
  "nothing's left when every item is done, revoked, or waits on the user's answer",
);
check(same(left([user("[text 1] a"), user("[text 2] b"), reply(status(1, "in_progress"), tell(2, "FYI"))]), [1, 2]), "items in line or stopped are left to do, in order, a note on one or not");

// ---- whether the last reply was cut short (Resume), from the chat as saved
{
  const saved = (...messages) => messages.map((m, i) => ({ id: `m${i}`, createdAt: i, ...m }));
  const finished = { role: "assistant", text: "Done.", finished: true };
  const cut = { role: "assistant", text: "Partway" };
  check(
    interrupted(saved({ role: "user", text: "[text 1] a" })) &&
      !interrupted(saved({ role: "user", text: "[text 1] a" }, finished)) &&
      interrupted(saved({ role: "user", text: "[text 1] a" }, cut)) &&
      !interrupted(saved({ role: "user", text: "[text 1] a" }, finished, { role: "user", text: "[revoke 1]" }, { role: "user", text: "[done 1]" }, { role: "user", text: "[unrevoke 1]" })) &&
      interrupted(saved({ role: "user", text: "[text 1] a" }, finished, { role: "user", text: "[text 2] b" })),
    "cut short: no reply yet, or one stopped, failed or out of steps, or something for the agent with no reply since; not one the agent ended, revokes and items marked done after it or not",
  );
  // A command run from a reply asks for a follow-up without adding an item.
  const ran = "[terminal] Ran npm test in the terminal (exit code 1)\n\n```\nfail\n```";
  check(
    same(userCall(ran), { name: "terminal", text: ran.slice("[terminal] ".length) }) && sentText(ran, []) === ran && interrupted(saved({ role: "user", text: "[text 1] a" }, finished, { role: "user", text: ran })) && same(left([user("[text 1] a"), reply(status(1, "done")), user(ran)]), []) && specOf([user("[text 1] a"), user(ran)], false).length === 1,
    "the agent owes a reply to a terminal result, without a new spec item",
  );
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
