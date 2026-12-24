import { answerTo, type Answered, type Asked } from "./work";

/** Colors' numbers are handed over, not copied. */
const say = (said: Answered) => {
  const colors = "answer" in said && said.answer && !Array.isArray(said.answer) ? said.answer : null;
  self.postMessage(said, { transfer: colors ? [colors.ends.buffer, colors.spans.buffer] : [] });
};

self.onmessage = ({ data: { id, asked } }: MessageEvent<{ id: number; asked: Asked }>) => {
  answerTo(asked).then(
    (answer) => say({ id, answer }),
    (err: unknown) => say({ id, failed: String(err) }),
  );
};
