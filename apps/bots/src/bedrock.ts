import { BedrockRuntimeClient, ConverseCommand, type ContentBlock, type ConverseCommandInput, type ConverseCommandOutput, type Message, type ToolUseBlock } from "@aws-sdk/client-bedrock-runtime";
import { FINISH_REVIEW, parseReview, type Review } from "./prompt";

/** One request to Bedrock's Converse API. */
export type Converse = (input: ConverseCommandInput) => Promise<ConverseCommandOutput>;

/** Converse, on Bedrock in this region; a request gives up after 8 minutes, before the worker's 10 run out, so its run can say why. */
export function bedrockConverse(region?: string): Converse {
  const client = new BedrockRuntimeClient({ region, maxAttempts: 1, requestHandler: { requestTimeout: 8 * 60_000 } });
  return (input) => client.send(new ConverseCommand(input));
}

export interface Asked {
  modelId: string;
  system: string;
  user: string;
}

export interface Reviewed {
  review: Review;
  inputTokens: number;
  outputTokens: number;
}

/** How many tokens a reply may have: its thinking, then its call. */
const MAX_TOKENS = 16_000;

/**
 * Asks Claude for the review, which it gives by calling finish_review. The call isn't forced (toolChoice "tool"): Claude Sonnet
 * 5.5 and the models after it refuse a forced tool, so the system prompt asks for the call, the tool is strict (its input as its
 * schema has it), and a reply without the call, or with one that's wrong, is answered once asking for it again.
 */
export async function askForReview(converse: Converse, asked: Asked): Promise<Reviewed> {
  const messages: Message[] = [{ role: "user", content: [{ text: asked.user }] }];
  let inputTokens = 0;
  let outputTokens = 0;
  for (let turn = 0; ; turn++) {
    const response = await converse({
      modelId: asked.modelId,
      system: [{ text: asked.system }],
      messages,
      toolConfig: {
        tools: [{ toolSpec: { name: FINISH_REVIEW.name, description: FINISH_REVIEW.description, inputSchema: { json: FINISH_REVIEW.schema }, strict: true } }],
        toolChoice: { auto: {} },
      },
      inferenceConfig: { maxTokens: MAX_TOKENS },
    });
    inputTokens += response.usage?.inputTokens ?? 0;
    outputTokens += response.usage?.outputTokens ?? 0;
    const message = response.output?.message;
    const calls = (message?.content ?? []).flatMap((block): ToolUseBlock[] => (block.toolUse ? [block.toolUse] : []));
    const call = calls.find((use) => use.name === FINISH_REVIEW.name);
    const got = call ? parseReview(call.input) : { problem: "Call finish_review with your verdict, summary and comment." };
    if (!("problem" in got)) return { review: got, inputTokens, outputTokens };
    if (!message || turn > 0) throw new Error(`Claude didn’t finish the review (it stopped: ${response.stopReason ?? "no reply"}). ${got.problem}`);
    const answers: ContentBlock[] = calls.map((use) => ({ toolResult: { toolUseId: use.toolUseId, status: "error", content: [{ text: got.problem }] } }));
    messages.push(message, { role: "user", content: [...answers, { text: `${got.problem} Answer only with that call.` }] });
  }
}

/**
 * A run's credits, from its tokens: what they cost at Claude Sonnet 5.5's list price ($2 a million in, $10 out), a credit to
 * the cent, to two places.
 */
export function credits(inputTokens: number, outputTokens: number): number {
  return Math.round((inputTokens * 2 + outputTokens * 10) / 100) / 100;
}
