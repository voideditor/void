import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { createElement, type ReactNode } from "react";

/**
 * A reply's code blocks colored by their language, as the Files tab's editor colors a file (CodeMirror's parsers, the tok-…
 * classes: docs/design.md, Code block). Loaded apart from the chat (Markdown imports it), as its languages are.
 */

/** Its language, by its fence's word: a language's name or alias (ts, bash), else as a file's extension (py, md). */
const describe = (name: string): LanguageDescription | null =>
  LanguageDescription.matchLanguageName(languages, name) ?? LanguageDescription.matchFilename(languages, `code.${name}`);

/** The languages loaded as the app starts, so a block in one is colored from its first frame. */
const COMMON = ["ts", "tsx", "js", "bash", "python", "json", "html"];
void Promise.all(COMMON.map((name) => load(name)));

/** False for an unknown language or a parser that couldn't load: the block stays plain. */
export async function load(name: string): Promise<boolean> {
  const description = describe(name);
  if (!description) return false;
  try {
    await description.load();
    return true;
  } catch {
    return false;
  }
}

/** Blocks colored already, the newest last: a reply drawn again isn't parsed again. */
const done = new Map<string, ReactNode[]>();

/** `code` colored as `name`'s language: its tokens as spans of their tok-… classes; null till that language has loaded. */
export function colored(name: string, code: string): ReactNode[] | null {
  const parser = describe(name)?.support?.language.parser;
  if (!parser) return null;
  const key = `${name}\n${code}`;
  const kept = done.get(key);
  if (kept) return kept;
  let out: ReactNode[] = [];
  const put = (text: string, classes: string) => out.push(classes ? createElement("span", { key: out.length, className: classes }, text) : text);
  try {
    highlightCode(code, parser.parse(code), classHighlighter, put, () => out.push("\n"));
  } catch {
    // Never lose the chat to one parser. Discard any partial output and cache the plain block, not a request to load it again.
    out = [code];
  }
  done.set(key, out);
  if (done.size > 500) done.delete(done.keys().next().value ?? "");
  return out;
}
