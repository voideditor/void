import { firstMode, firstShipSettings, settingValue, SHIP_MODES, type ShipMarks, type ShipMode, type ShipSettings, type ShipState } from "../shared/ship";
import { dataFile } from "./data";
import { hasPullRequests } from "./github";
import { emit } from "./ipc";

/**
 * What a task's green button does, as kept (ship.json; docs/design.md, Ship button): the mode picked, if one's been; each
 * mode's settings where they've been changed; and the tasks' marks (main/ship.ts: the step last asked, Review done or skipped), by their worktrees.
 */
interface Saved {
  mode?: ShipMode;
  settings?: Partial<Record<ShipMode, Partial<ShipSettings>>>;
  marks?: Record<string, ShipMarks>;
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
  return { mode: saved.mode ?? suggested(), picked: saved.mode !== undefined, opened: saved.opened === true, settings, marks: saved.marks ?? {} };
}

/** Its menu opened: kept, for good. */
export const menuOpened = (): Promise<Saved> => file.change((saved) => ({ ...saved, opened: true }));

/** Each task's step asked last forgotten (a mode picked, a setting changed): what's next may be asked by itself again. */
const unasked = (marks: Record<string, ShipMarks> = {}): Record<string, ShipMarks> => Object.fromEntries(Object.entries(marks).map(([worktree, { asked: _asked, ...kept }]) => [worktree, kept]));

/** A mode picked: kept, each task's step asked last forgotten (its Review done or skipped kept: that's its work's). */
export const pickMode = (mode: ShipMode): Promise<Saved> => file.change((saved) => ({ ...saved, mode, marks: unasked(saved.marks) }));

export const setSetting = (mode: ShipMode, key: keyof ShipSettings, value: boolean | number): Promise<Saved> =>
  file.change((saved) => ({ ...saved, settings: { ...saved.settings, [mode]: { ...saved.settings?.[mode], [key]: value } }, marks: unasked(saved.marks) }));

/** A task's marks changed (main/ship.ts): kept; with none left, it's gone. */
export const markTask = (worktree: string, change: (marks: ShipMarks) => ShipMarks): Promise<Saved> =>
  file.change((saved) => {
    const { [worktree]: was, ...others } = saved.marks ?? {};
    const now = change(was ?? {});
    return { ...saved, marks: Object.keys(now).length > 0 ? { ...others, [worktree]: now } : others };
  });
