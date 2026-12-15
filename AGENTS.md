# Void

The desktop app (Electron, React) is `apps/desktop`; its site is `apps/site`; the copy-on-write worktree tool is
`packages/cow-worktree`.

## UI

Build every screen from the style guide, [docs/design.md](docs/design.md): its tokens (`apps/desktop/src/renderer/tokens.css`)
and components (`ui.css`, `ui/`). No size, color, corner or font of a screen's own; if the guide lacks something, add it
there first. After a UI change, build, then run `node apps/desktop/scripts/tour.js <folder>` and look over every screen,
light and dark.

## Checks

- Build with `pnpm --filter @void/desktop build`, then run a test with `node apps/desktop/e2e/<test>.js`. The tests
  drive the built app, hidden, with `--mock-ai` and scratch data: they never call a real model.
- After a UI change, run the jitter sweep of the part it's in (`e2e/jitter-boards.js`, `-chat`, `-side`, `-settings`, a
  screen's name to narrow it): every control there clicked, its menus picked from, typed in, each frame checked for a flash
  or a jump. A control it can't undo is named in its `DENY` (`e2e/lib/jitter.js`).
- Lint with `pnpm --filter @void/desktop lint` (oxlint, type-aware: `apps/desktop/.oxlintrc.json`). No errors; its size
  and complexity warnings are limits to stay under.
- Don't run a formatter: the code is formatted by hand.
