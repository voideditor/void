import { firstMode, firstShipSettings, settingValue, SHIP_MODES, type ShipMode, type ShipRun, type ShipSettings, type ShipState } from "../shared/ship";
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
  /** Its menu's been opened, ever (its arrow's dot gone). */
  opened?: true;
}
const file = dataFile<Saved>("ship.json", () => ({}));

/** Whether their GitHub has a pull request of theirs: asked once a run of the app, and not waited on. */
let has: boolean | null = null;
let asking = false;

/**
 * The mode till one's picked: the pull request's Manual for someone who's opened a pull request on GitHub, else Push's Manual (if it can't be told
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
  // Each as kept, where it's one a setting can be (one kept by a version before, or by hand, that can't: as at first).
  for (const mode of SHIP_MODES) {
    for (const [key, value] of Object.entries(saved.settings?.[mode] ?? {})) {
      const known = (["fix", "loops", "anyway"] as const).find((k) => k === key);
      const kept = known && settingValue(known, value);
      if (known && kept !== null && kept !== undefined) Object.assign(settings[mode], { [known]: kept });
    }
  }
  return { mode: saved.mode ?? suggested(), picked: saved.mode !== undefined, opened: saved.opened === true, settings, runs: saved.runs ?? {} };
}

/** Its menu opened: kept, for good. */
export const menuOpened = (): Promise<Saved> => file.change((saved) => ({ ...saved, opened: true }));

/** A mode picked: kept. Every run's of the mode before it, so they go. */
export const pickMode = (mode: ShipMode): Promise<Saved> => file.change((saved) => ({ ...saved, mode, runs: {} }));

export const setSetting = (mode: ShipMode, key: keyof ShipSettings, value: boolean | number): Promise<Saved> =>
  file.change((saved) => ({ ...saved, settings: { ...saved.settings, [mode]: { ...saved.settings?.[mode], [key]: value } } }));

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
