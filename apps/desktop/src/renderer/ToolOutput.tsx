import type { ReactElement } from "react";
import { reportBody } from "../shared/reports";
import { Markdown } from "./Markdown";

type Input = Record<string, unknown>;

export const isRecord = (value: unknown): value is Input => typeof value === "object" && value !== null;
export const isString = (value: unknown): value is string => typeof value === "string";
export const str = (value: unknown) => (isString(value) ? value : "");

/** Its text where it has one, else all of it. */
export function outputText(output: unknown): string {
  const o = isRecord(output) ? output : {};
  return [output, o.output, o.content, o.screen, o.report, o.matches, o.transcript].find(isString) ?? JSON.stringify(output, null, 2);
}

const isLink = (value: unknown): value is { url: string; title?: unknown } => isRecord(value) && isString(value.url);

/** What's said after a command's output: it timed out, or the code it exited with, where that isn't 0. */
function exitNote(exitCode: unknown, timedOut: unknown): string | null {
  if (timedOut === true) return "Timed out";
  return typeof exitCode === "number" && exitCode !== 0 ? `Exit code ${exitCode}` : null;
}

/** A command's output as it printed it, its exit code after it where that isn't 0 (timed out, said so); nothing to show, null. */
function commandOutput(printed: string, exitCode: unknown, timedOut: unknown): ReactElement | null {
  const note = exitNote(exitCode, timedOut);
  if (!printed.trim() && !note) return null;
  return (
    <>
      {printed.trim() && <pre className="tool-call-output">{printed.trimEnd()}</pre>}
      {note && <p className="tool-call-note">{note}</p>}
    </>
  );
}

/** What opens under a call's line (ToolCall). Images and screenshots open from their thumbnails alone. */
export function shownOutput(output: unknown): ReactElement | null {
  if (!isRecord(output)) return null;
  return wordsOutput(output) ?? mediaOutput(output);
}

/** A command's output, or a background agent's report: words, as it gave them. */
function wordsOutput(output: Input): ReactElement | null {
  if (isString(output.output) && "exitCode" in output) return commandOutput(output.output, output.exitCode, output.timedOut);
  const body = isString(output.report) ? reportBody(output.report) : "";
  return body.trim() ? <div className="tool-call-report"><Markdown text={body} /></div> : null;
}

/** A file other than an image, a search's links, answers. */
function mediaOutput(output: Input): ReactElement | null {
  const { data, mediaType, sources, answers } = output;
  if (isString(data) && isString(mediaType) && !mediaType.startsWith("image/")) {
    return <p className="tool-call-note">{`${str(output.path ?? output.url)} (${mediaType})`}</p>;
  }
  const links = [output, sources].find((value): value is unknown[] => Array.isArray(value)) ?? [];
  if (links.length > 0 && links.every(isLink)) {
    return <ul className="tool-call-links">{links.map((r, i) => <li key={i}><a className="link" href={r.url} target="_blank" rel="noreferrer">{str(r.title) || r.url}</a></li>)}</ul>;
  }
  if (isRecord(answers)) {
    return <dl className="tool-call-answers">{Object.entries(answers).map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{str(answer)}</dd></div>)}</dl>;
  }
  return null;
}
