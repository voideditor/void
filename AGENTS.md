# Void

The desktop app (Electron, React) is `apps/desktop`; its site is `apps/site`; the copy-on-write worktree tool is
`packages/cow-worktree`.

Run the app from source with `pnpm --filter @void/desktop start`, or `node apps/desktop/scripts/dev-sign.mjs` before
`electron .`: on a Mac with Glass Devtools' Developer ID, it signs the checkout's Electron as Void once, so it and the
installed app share their Keychain key with no password asked.

## UI

Build every screen from the style guide, [docs/design.md](docs/design.md): its tokens (`apps/desktop/src/renderer/tokens.css`)
and components (`ui.css`, `ui/`). No size, color, corner or font of a screen's own; if the guide lacks something, add it
there first. After a UI change, build, then run `node apps/desktop/scripts/tour.js <folder>` and look over every screen,
light and dark.

Keep the underlying UI unchanged while a native file or folder picker is open. Start loading indicators,
disable buttons and change labels only after the user selects a path. Cancel must leave the original state intact.

## Checks

- Build with `pnpm --filter @void/desktop build`, then run a test with `node apps/desktop/e2e/<test>.js`. The tests
  drive the built app, hidden, with `--mock-ai` and scratch data: they never call a real model.
- `node apps/desktop/e2e/run.js [test ...]` runs them (all, unnamed) as many at once as there are cores, the longest first;
  a test with parts (a sweep's groups of screens, flicker.js's passes: `--parts` lists them) has each run apart, at once. Each in a
  scratch folder of its own (`e2e/lib/scratch.js`): tests, and checkouts, never share one. A test waits on what it's
  checking, never a fixed sleep where a condition will do.
- speed.js (how fast the app answers, against the clock) isn't in a full run: CI runs it on a Mac of its own
  (`.github/workflows/speed.yml`), on each push to main that changes the app. Named (`run.js speed`), it runs alone. So do
  load.js (a hundred chats, long ones, many previews) and load-side.js (each tab beside a chat with a great deal in it):
  each on a Mac of its own in CI, at once; locally only when a change is theirs to check (`--profile` on load.js prints
  where the time goes). Besides times, they count what can't vary by computer: the processes started, each tab's rows drawn.
- After a UI change, run the jitter sweep of the part it's in through run.js, its groups of screens at once (`node
  apps/desktop/e2e/run.js jitter-boards`, `-chat`, `-side`, `-settings`; `jitter-boards›the boards` for a group, or
  `node apps/desktop/e2e/jitter-boards.js board` for one screen): every control there clicked, its menus picked from, typed
  in, each frame checked for a flash or a jump. A control it can't undo is named in its `DENY` (`e2e/lib/jitter.js`).
- Lint with `pnpm --filter @void/desktop lint` (oxlint, type-aware: `apps/desktop/.oxlintrc.json`). No errors; its size
  and complexity warnings are limits to stay under.
- Don't run a formatter: the code is formatted by hand.
