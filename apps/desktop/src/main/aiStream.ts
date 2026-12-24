import type { UIMessageChunk } from "ai";
import type { Produced } from "./agent/loop";
import { messageOf } from "./cli-agents/types";
import { getHarness, type HarnessTurnOutcome, type HarnessTurnPlan } from "./harnesses";

/** Forward chunks and record how the turn ended. A thrown stream still has a partial reply to save. */
export async function forward(chunks: Produced["chunks"], send: (chunk: UIMessageChunk) => void) {
  const seen = new Set<string>();
  let steps = 0;
  let finishReason: string | undefined;
  try {
    for await (const chunk of chunks) {
      seen.add(chunk.type);
      if (chunk.type === "start-step") steps++;
      if (chunk.type === "finish") finishReason = chunk.finishReason;
      send(chunk);
    }
  } catch (err) {
    seen.add("error");
    send({ type: "error", errorText: messageOf(err) });
  }
  return { seen, steps, finishReason };
}

/** Runs the active harness's optional post-turn hook without blocking reply settlement. */
export function runHarnessAfterTurn(
  plan: HarnessTurnPlan | undefined,
  result: HarnessTurnOutcome,
): void {
  if (!plan) return;
  void getHarness(plan.id).afterTurn?.(result).catch(() => {});
}

