/**
 * A bot's name in sentence case, as asked of the model, should it answer in Title Case (the user's call, Dec 19: "no All
 * Cap Titles, it should be Sentence caps"): its first word capitalized, a later word lowercased where it's only capitalized
 * (Coverage), not where it's more (UI, PR, GitHub).
 */
export function sentenceCase(name: string): string {
  const [first = "", ...rest] = name.split(" ");
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest.map((word) => (/^[A-Z][a-z]+$/.test(word) ? word.toLowerCase() : word))].join(" ");
}
