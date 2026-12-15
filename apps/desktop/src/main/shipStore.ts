import { firstMode, firstShipSettings, SHIP_MODES, type ShipMode, type ShipRun, type ShipSettings, type ShipState } from "../shared/ship";
import { dataFile } from "./data";
import { hasPullRequests } from "./github";
import { emit } from "./ipc";

/**
 * What a task's green button does, as kept (ship.json; docs/design.md, Ship button): the mode picked, if one's been; each
 * mode's settings where they've been changed; and the tasks' runs (main/ship.ts runs them), by their worktrees.
 */
interface Saved {
  mode?: ShipMode;
  settings?: Partial<Record<ShipMode, Partial<ShipSettings>>>;
  runs?: Record<string, ShipRun>;
}
const file = dataFile<Saved>("ship.json", () => ({}));

/** Whether their GitHub has a pull request of theirs: asked once a run of the app, and not waited on. */
let has: boolean | null = null;
let asking = false;

/**
 * The mode till one's picked: Create PR for someone who's opened a pull request on GitHub, else Push (if it can't be told
 * too). Push till GitHub's answered; the page is told once it has, if the answer changes it.
 */
function suggested(): ShipMode {
  if (!asking) {
    asking = true;
    void hasPullRequests().then(
      (found) => {
        has = found === true;
        if (has) emit("state:changed");
      },
      () => {},
    );
  }
  return firstMode(has === true);
}

export async function shipState(): Promise<ShipState> {
  const saved = await file.read();
  const settings = firstShipSettings();
  for (const mode of SHIP_MODES) Object.assign(settings[mode], saved.settings?.[mode]);
  return { mode: saved.mode ?? suggested(), picked: saved.mode !== undefined, settings, runs: saved.runs ?? {} };
}

/** A mode picked: kept. Every run's of the mode before it, so they go. */
export const pickMode = (mode: ShipMode): Promise<Saved> => file.change((saved) => ({ ...saved, mode, runs: {} }));

export const setSetting = (mode: ShipMode, key: keyof ShipSettings, on: boolean): Promise<Saved> =>
  file.change((saved) => ({ ...saved, settings: { ...saved.settings, [mode]: { ...saved.settings?.[mode], [key]: on } } }));

export const saveRun = (run: ShipRun): Promise<Saved> => file.change((saved) => ({ ...saved, runs: { ...saved.runs, [run.worktree]: run } }));

/** A mode's settings changed: its runs that stopped look again, as if their work had moved on. */
export const wakeRuns = (mode: ShipMode): Promise<Saved> =>
  file.change((saved) => ({
    ...saved,
    runs: Object.fromEntries(Object.entries(saved.runs ?? {}).map(([worktree, { head: _head, ...run }]) => [worktree, run.mode === mode ? run : { ...run, ...(_head !== undefined && { head: _head }) }])),
  }));

export const dropRun = (worktree: string): Promise<Saved> =>
  file.change((saved) => {
    const { [worktree]: _gone, ...runs } = saved.runs ?? {};
    return { ...saved, runs };
  });
