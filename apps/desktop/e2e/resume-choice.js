// Which chats a quit cuts off go on by themselves as Void next starts (main/replies.ts resumableOnQuit): one replying or asked
// for; not one stopped or withdrawn whose Stop the quit cut off before it was saved, one whose turn was over, nor one waiting
// on the user (an approval, an answer), however its request is shown. Drives the built module alone, no app.
const assert = require("node:assert/strict");
const test = require("node:test");
const { asking, replies, resumableOnQuit } = require("../dist/main/replies");

const going = (more = {}) => ({ state: "going", controller: new AbortController(), since: 1, message: null, stopped: false, keepSteers: false, take: async () => [], undelivered: false, ...more });

test("a quit resumes the chats replying or asked for, not those stopped, withdrawn, over or waiting on the user", async (t) => {
  t.after(() => replies.clear());
  replies.set("asked", { state: "asked" });
  replies.set("streaming", going());
  replies.set("stopped", going({ stopped: true }));
  replies.set("withdrawn", going({ withdrawn: true }));
  replies.set("over", going({ over: true }));
  const question = going();
  replies.set("question", question);
  const answer = Promise.withResolvers();
  const waiting = asking(question, answer.promise);
  const approval = going();
  replies.set("approval", approval);
  const allowed = asking(approval, Promise.resolve(true));
  assert.deepEqual(resumableOnQuit(), ["asked", "streaming"]);
  // Answered, it's replying again: a quit then resumes it.
  answer.resolve("8%");
  assert.equal(await waiting, "8%");
  assert.equal(await allowed, true);
  assert.deepEqual(resumableOnQuit(), ["asked", "streaming", "question", "approval"]);
});
