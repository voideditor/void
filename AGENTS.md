# Void

The desktop app (Electron, React) is `apps/desktop`; its site is `apps/site`; the copy-on-write worktree tool is
`packages/cow-worktree`.

Before changing how the app runs Claude Code, Codex, Cursor or any other coding agent, or how messages reach one, read
[docs/README_api.md](docs/README_api.md), and keep it true.

Run the app from source with `pnpm --filter @void/desktop start`, or `node apps/desktop/scripts/dev-sign.mjs` before
`electron .`: on a Mac with Glass Devtools' Developer ID, it signs the checkout's Electron as Void once, so it and the
installed app share their Keychain key with no password asked. It shares the installed app's data folder too, so it won't
start while that's running (its start would stop every reply going there): give it a folder of its own with `VOID_DATA_DIR`.

## UI

Build every screen from the style guide, [docs/design.md](docs/design.md): its tokens (`apps/desktop/src/renderer/tokens.css`)
and components (`ui.css`, `ui/`). No size, color, corner or font of a screen's own; if the guide lacks something, add it
there first. After a UI change, build, then run `node apps/desktop/scripts/tour.js <folder>` and look over every screen,
light and dark.

Keep the underlying UI unchanged while a native file or folder picker is open. Start loading indicators,
disable buttons and change labels only after the user selects a path. Cancel must leave the original state intact.

## Checks

- Build and lint locally: `pnpm --filter @void/desktop build`, `pnpm --filter @void/desktop lint` (oxlint, type-aware:
  `apps/desktop/.oxlintrc.json`). No errors; its size and complexity warnings are limits to stay under.
- Never run an e2e or speed test locally: they run in GitHub Actions. The e2e tests (`apps/desktop/e2e/`) drive the built
  app, hidden, with `--mock-ai` and scratch data: they never call a real model. Every pull request runs them all
  (`.github/workflows/e2e.yml`), split across Macs by `e2e/run.js --shard`; `e2e-result` passes only if they all do.
- To run some on a pushed branch: `gh workflow run e2e.yml --ref <branch> -f checks="tasks jitter-boards›the boards"` (a
  part as test›part). `node apps/desktop/e2e/run.js <test ...> --list` lists what that runs and how long it takes,
  launching nothing.
- Read failures with `gh pr checks <pr>` and `gh run view <run> --log-failed`; a failed share's logs and screenshots are
  its artifact (`gh run download <run>`).
- Every session here spends the same 5,000 GitHub requests an hour, and a few reading CI job by job use them up for all.
  Read a run's logs at once, `gh run view <run> --log` (4 requests), not each of its jobs' by `gh api`. Wait on CI with
  watch_checks (Void's own tool: a pull request, a commit, or up to 20 runs), one request for every session waiting. Without
  it, `gh pr checks <pr> --watch --interval 30` (GraphQL: a limit of its own), or for several runs one `gh run list
  --workflow e2e.yml --limit 20 --json databaseId,status,conclusion` every 30 s, never `gh run watch` or a `gh run view` for
  each. `gh api rate_limit` can say thousands are left when none are: `gh api -i user` has the real count.
- The timed tests aren't in that run: `speed.js` (how fast the app answers), `load.js` (a hundred chats, long threads and
  many previews), `load-side.js` (large side tabs), and `freeze.js` (nothing freezes: how long each action holds the page,
  on a turn of 549 files and a 28 MB chat, and which of our functions its time went to; what's done with changes fails past
  100 ms, and opening that chat past 200, on the Mac the limits are for). Run them only in GitHub Actions.
  `.github/workflows/speed.yml` runs each on its own Mac, in parallel, on every pull request and each push to main that changes
  the app; by hand, `gh workflow run speed.yml --ref <branch>`. freeze.js's CPU profiles are its run's artifact.
- After a UI change, run the jitter sweep of the part it's in (`-f checks=jitter-boards`, `jitter-chat`, `jitter-side`,
  `jitter-settings`; `jitter-boards›the boards` for a group of its screens): every control there clicked, its menus picked
  from, typed in, each frame checked for a flash or a jump. A control it can't undo is named in its `DENY`
  (`e2e/lib/jitter.js`).
- A test with parts (a sweep's groups of screens, flicker.js's passes: `--parts` lists them) has each run apart, at once.
  Each in a scratch folder of its own (`e2e/lib/scratch.js`): tests never share one. A test waits on what it's checking,
  never a fixed sleep where a condition will do.
- A test that measures to the pixel launches the app with `RETINA` (`e2e/lib/retina.js`): drawn at 2x, as on a Retina
  Mac, whatever the screen (CI's is 1x).
- Don't run a formatter: the code is formatted by hand.
