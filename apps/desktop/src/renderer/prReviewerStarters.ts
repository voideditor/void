/**
 * What a PR reviewer can start from (BotSetup's Start from), with nothing written yet: each its name and its instructions, yours
 * to change. UI quality first (the user's call, Dec 18).
 */
export const REVIEWER_STARTERS: readonly { name: string; instructions: string }[] = [
  {
    name: "UI quality",
    instructions:
      "Check that every screen it changes looks right in light and dark: aligned, consistent with the app's style, nothing cut off or overlapping. Run the screenshot tests it touches.",
  },
  {
    name: "Tests",
    instructions:
      "Check that every change comes with tests that cover it, and that the tests it touches were run and pass. Fail on a change with no test, or on a test skipped, weakened or failing.",
  },
  {
    name: "Code quality",
    instructions:
      "Check that the code is as simple as it can be: no duplicated logic, dead code, needless abstraction or complexity. Fail on anything a reader would have to work to follow.",
  },
  {
    name: "Security",
    instructions:
      "Check for secrets or keys committed, user input reaching a query, command or path unchecked, new endpoints without an auth check, and dependencies added with known vulnerabilities. Fail on anything that could expose data or credentials.",
  },
  {
    name: "Accessibility",
    instructions:
      "Check that every control it adds or changes works with the keyboard and a screen reader: a label on each, focus visible and in order, enough contrast, nothing said by color alone.",
  },
  {
    name: "Performance",
    instructions:
      "Check for work that grows with the data on a common path: queries or requests in loops, whole lists drawn again on each keystroke, large payloads, blocking calls. Fail on anything that makes a common action slower.",
  },
  {
    name: "Docs",
    instructions:
      "Check that every change users or other developers will notice is documented: the README, docs and changelog updated, and a comment saying why wherever the code alone doesn't.",
  },
  {
    name: "No flashes",
    instructions:
      "Check that nothing it changes flashes, flickers or jumps as it loads: each screen appears whole, at once, with nothing arriving late or moving after it's drawn.",
  },
];
