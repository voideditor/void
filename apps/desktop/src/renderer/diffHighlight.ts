import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode, type Highlighter } from "@lezer/highlight";
import { tokenize, type HunkData, type HunkTokens, type TokenNode } from "react-diff-view";

// These classes have no style in tokens.css. Let Lezer join them to adjacent plain text instead of
// mounting a span for every operator, bracket and variable. Keep styled combinations such as tok-definition.
const plain = new Set(["tok-operator", "tok-punctuation", "tok-variableName", "tok-variableName2", "tok-variableName tok-local", "tok-labelName"]);
const diffHighlighter: Highlighter = {
  style(tags) {
    const classes = classHighlighter.style(tags);
    return classes && plain.has(classes) ? null : classes;
  },
};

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
    highlightCode(text, parser.parse(text), diffHighlighter, (code, classes) => out.push(span(code, classes)), () => out.push({ type: "text", value: "\n" }));
    return out;
  };
  return (hunks) => tokenize(hunks, { highlight: true, refractor: { highlight }, language: name });
}
