import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentBlock, ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { askForReview, type Converse } from "../src/bedrock";

const asked = { modelId: "global.anthropic.claude-sonnet-5-5", system: "Check tests.", user: "Pull request #1" };

/** Converse answering with these replies in turn, keeping what it was asked. */
function converseWith(...replies: ContentBlock[][]): Converse & { asked: ConverseCommandInput[] } {
  const seen: ConverseCommandInput[] = [];
  const converse = async (input: ConverseCommandInput): Promise<ConverseCommandOutput> => {
    seen.push(structuredClone(input));
    const content = replies[seen.length - 1];
    if (!content) throw new Error("asked too often");
    return {
      output: { message: { role: "assistant", content } },
      stopReason: content.some((block) => block.toolUse) ? "tool_use" : "end_turn",
      usage: { inputTokens: 1000, outputTokens: 100, totalTokens: 1100 },
      metrics: { latencyMs: 1 },
      $metadata: {},
    };
  };
  return Object.assign(converse, { asked: seen });
}

const call = (input: unknown, toolUseId = "t1"): ContentBlock => ({ toolUse: { toolUseId, name: "finish_review", input: input as never } });

test("a finish_review call is the review", async () => {
  const converse = converseWith([{ text: "Looking." }, call({ verdict: "pass", summary: "Tested.", comment: "Good." })]);
  const got = await askForReview(converse, asked);
  assert.deepEqual(got, { review: { verdict: "pass", summary: "Tested.", comment: "Good." }, inputTokens: 1000, outputTokens: 100 });
  assert.equal(converse.asked.length, 1);
  const input = converse.asked[0];
  assert.equal(input.modelId, asked.modelId);
  assert.deepEqual(input.system, [{ text: "Check tests." }]);
  assert.deepEqual(input.toolConfig?.toolChoice, { auto: {} });
  assert.equal(input.toolConfig?.tools?.[0].toolSpec?.name, "finish_review");
  assert.equal(input.toolConfig?.tools?.[0].toolSpec?.strict, true);
});

test("a reply in text is asked once more for the call", async () => {
  const converse = converseWith([{ text: "It fails: no tests." }], [call({ verdict: "fail", summary: "No tests.", comment: "Add some." })]);
  const got = await askForReview(converse, asked);
  assert.equal(got.review.verdict, "fail");
  assert.deepEqual([got.inputTokens, got.outputTokens], [2000, 200]);
  const [, again] = converse.asked;
  assert.equal(again.messages?.length, 3);
  assert.deepEqual(again.messages?.[1], { role: "assistant", content: [{ text: "It fails: no tests." }] });
  assert.equal(again.messages?.[2].role, "user");
  assert.match(again.messages?.[2].content?.[0].text ?? "", /Call finish_review.*Answer only with that call\./);
});

test("a call that's wrong gets its tool result as an error, and is asked again", async () => {
  const converse = converseWith([call({ verdict: "maybe", summary: "Hm.", comment: "" }, "t9")], [call({ verdict: "pass", summary: "Fine.", comment: "" }, "t10")]);
  const got = await askForReview(converse, asked);
  assert.equal(got.review.summary, "Fine.");
  const answer = converse.asked[1].messages?.[2].content ?? [];
  assert.equal(answer[0].toolResult?.toolUseId, "t9");
  assert.equal(answer[0].toolResult?.status, "error");
  assert.match(answer[0].toolResult?.content?.[0].text ?? "", /"pass" or "fail"/);
  assert.match(answer[1].text ?? "", /Answer only with that call/);
});

test("no call after being asked again is an error", async () => {
  const converse = converseWith([{ text: "Hmm." }], [{ text: "Still thinking." }]);
  await assert.rejects(askForReview(converse, asked), /Claude didn’t finish the review \(it stopped: end_turn\)/);
  assert.equal(converse.asked.length, 2);
});
