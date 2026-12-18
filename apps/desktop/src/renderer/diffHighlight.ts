import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { tokenize, type HunkData, type HunkTokens, type TokenNode } from "react-diff-view";

/**
 * Colors a file's changed lines by its language, as the Files tab's editor does (CodeMirror's parser, its tok-… classes); null
 * for a file whose language it doesn't know. Loaded with the first file shown, as the editor's languages are.
 */
export async function highlighterFor(name: string): Promise<((hunks: HunkData[]) => HunkTokens) | null> {
  const description = LanguageDescription.matchFilename(languages, name);
  if (!description) return null;
  const { parser } = (await description.load()).language;
  // react-diff-view asks refractor for the tokens: this answers in its shape, spans with the classes of their syntax.
  const highlight = (text: string) => {
    const out: TokenNode[] = [];
    const span = (code: string, classes: string): TokenNode =>
      classes ? { type: "element", tagName: "span", properties: { className: classes.split(" ") }, children: [{ type: "text", value: code }] } : { type: "text", value: code };
    highlightCode(text, parser.parse(text), classHighlighter, (code, classes) => out.push(span(code, classes)), () => out.push({ type: "text", value: "\n" }));
    return out;
  };
  return (hunks) => tokenize(hunks, { highlight: true, refractor: { highlight }, language: name });
}
