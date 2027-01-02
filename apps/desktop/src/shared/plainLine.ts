/** A code block's fence, or a line across. */
const NO_WORDS = /^\s*(?:```|~~~|([-*_])(?:\s*\1){2,}\s*$)/;
/** What starts a line of markdown: a heading's, a quote's, a list's; each with the space that makes it one, so "-5" keeps its sign. */
const STARTS = /^(?:\s*(?:#{1,6}\s|>|[-*+]\s(?:\s*\[[ xX]\]\s)?))+/;

/** The first line with words in some markdown, as plain text, for where none's drawn (a popup): a mark that isn't markdown's stays. */
export function plainLine(text: string): string {
  for (const line of text.split("\n")) {
    if (NO_WORDS.test(line)) continue;
    const words = line
      .slice(0, 1000)
      .replace(STARTS, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/(?<![\w*])\*(?=\S)([^*]+)(?<=\S)\*(?![\w*])/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .trim();
    if (words) return words;
  }
  return "";
}
