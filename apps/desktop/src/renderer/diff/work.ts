import { colorsOf, type Colors } from "./color";
import { filesIn, type ChangedFile } from "./text";

/** What the page asks of the worker: a diff's files, or the colors of some of a file's lines. */
export type Asked = { kind: "files"; diff: string } | { kind: "colors"; name: string; part: string };
export type Answer = ChangedFile[] | Colors | null;
/** What it says back, by the asking's own number: its answer, or that it couldn't. */
export type Answered = { id: number; answer: Answer } | { id: number; failed: string };

/** All that takes as long as a diff is long: done in the worker (worker.ts). In the page only where it can't have one (read.ts). */
export const answerTo = async (asked: Asked): Promise<Answer> => (asked.kind === "files" ? filesIn(asked.diff) : colorsOf(asked.name, asked.part));
