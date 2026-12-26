/**
 * The bots to start from (BotOnboard's Pick a starter bot): instructions to start from, each its name, what it checks in a line, and its
 * instructions, as a bot's are typed: what to check in each pull request, and what fails it.
 */
export interface BotExample {
  name: string;
  says: string;
  instructions: string;
}

export const BOT_EXAMPLES: readonly BotExample[] = [
  {
    name: "Tests",
    says: "Every change has a test that covers it",
    instructions:
      "Check that every change comes with tests that cover it, and that the tests it touches were run and pass. Fail on a change with no test, or on a test skipped, weakened or failing.",
  },
  {
    name: "Code quality",
    says: "Simple code, nothing duplicated or dead",
    instructions:
      "Check that the code is as simple as it can be: no duplicated logic, dead code, needless abstraction or complexity. Fail on anything a reader would have to work to follow.",
  },
  {
    name: "Security",
    says: "No secrets, injection or missing auth",
    instructions:
      "Check for secrets or keys committed, user input reaching a query, command or path unchecked, new endpoints without an auth check, and dependencies added with known vulnerabilities. Fail on anything that could expose data or credentials.",
  },
  {
    name: "UI quality",
    says: "Every screen right in light and dark",
    instructions:
      "Check that every screen it changes looks right in light and dark: aligned, consistent with the app's style, nothing cut off or overlapping. Run the screenshot tests it touches.",
  },
  {
    name: "No flashes",
    says: "Nothing flickers or jumps as it loads",
    instructions:
      "Check that nothing it changes flashes, flickers or jumps as it loads: each screen appears whole, at once, with nothing arriving late or moving after it's drawn.",
  },
  {
    name: "Accessibility",
    says: "Usable by keyboard and screen reader",
    instructions:
      "Check that every control it adds or changes works with the keyboard and a screen reader: a label on each, focus visible and in order, enough contrast, nothing said by color alone.",
  },
  {
    name: "Performance",
    says: "No work that grows with the data",
    instructions:
      "Check for work that grows with the data on a common path: queries or requests in loops, whole lists drawn again on each keystroke, large payloads, blocking calls. Fail on anything that makes a common action slower.",
  },
  {
    name: "Docs",
    says: "What people will notice is written down",
    instructions:
      "Check that every change users or other developers will notice is documented: the README, docs and changelog updated, and a comment saying why wherever the code alone doesn't.",
  },
];

/** What each of them reviews. Nothing tells a bot of a pull request yet (docs/design.md, Triggers), so it looks for them each run. */
const REVIEWS = "Review each open pull request that has changed since you last looked. Comment on it saying whether it passes, and what to fix if it doesn't.";

/** A bot's instructions started from an example: after what's written already (`now`), what it reviews, once, then what it checks. */
export const startedFrom = (now: string, { instructions }: BotExample): string => [now, now.includes(REVIEWS) ? "" : REVIEWS, instructions].filter(Boolean).join("\n\n");
