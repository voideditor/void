import { z } from "zod";

/** One line from the Mac helper. Each text replaces the previous hypothesis, including any words already final. */
export const speechResult = z.discriminatedUnion("type", [
  z.object({ type: z.literal("installing") }),
  z.object({ type: z.literal("listening") }),
  z.object({ type: z.literal("level"), level: z.number().min(0).max(1) }),
  z.object({ type: z.literal("text"), text: z.string(), isFinal: z.boolean() }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

export type DictationUpdate = z.infer<typeof speechResult> | { type: "finished" };
