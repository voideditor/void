// Measured results, written by packages/cow-worktree/bench/bench.py --json.
import large from "./data/large.json";
import medium from "./data/medium.json";

export type StrategyId = "cow" | "git" | "git-parallel" | "git-cp";

export interface Result {
  id: string;
  strategy: string;
  seconds: number;
  diskMB: number;
  statusMs: number;
  includesIgnored: boolean;
}

export interface Dataset {
  id: "medium" | "large";
  label: string;
  detail: string;
  date: string;
  machine: string;
  git: string;
  trackedFiles: number;
  runs: number;
  results: Result[];
}

export const datasets: Dataset[] = [
  {
    id: "medium",
    label: "Medium repo",
    detail: "20k tracked files (320 MB) plus a 40k-file node_modules (340 MB)",
    ...medium,
  },
  {
    id: "large",
    label: "Large repo",
    detail: "100k tracked files (1.7 GB) plus a 150k-file node_modules (1.2 GB)",
    ...large,
  },
];

export interface Lane {
  id: StrategyId;
  name: string;
  command: string;
  ours?: boolean;
}

export const lanes: Lane[] = [
  { id: "cow", name: "Efficient Worktrees", command: "cow-worktree my-feature", ours: true },
  {
    id: "git-parallel",
    name: "git worktree add, parallel checkout",
    command: "git -c checkout.workers=0 worktree add -b my-feature ../wt",
  },
  { id: "git", name: "git worktree add", command: "git worktree add -b my-feature ../wt" },
  {
    id: "git-cp",
    name: "Parallel checkout, then copy node_modules",
    command: "git -c checkout.workers=0 worktree add … && cp -c -R node_modules dist .env ../wt",
  },
];

export function result(dataset: Dataset, id: StrategyId): Result {
  const found = dataset.results.find((r) => r.id === id);
  if (!found) throw new Error(`benchmark data for ${dataset.id} has no "${id}" result`);
  return found;
}

/**
 * Disk used `t` seconds into a run. Linear, except for "git-cp", which replays its two
 * measured phases: the parallel checkout (same as "git-parallel"), then the cheap
 * copy-on-write copy of the ignored dirs.
 */
export function diskAt(dataset: Dataset, id: StrategyId, t: number): number {
  const r = result(dataset, id);
  const checkout = result(dataset, "git-parallel");
  if (id === "git-cp" && checkout.seconds < r.seconds) {
    if (t <= checkout.seconds) return (t / checkout.seconds) * checkout.diskMB;
    const copied = Math.min(1, (t - checkout.seconds) / (r.seconds - checkout.seconds));
    return checkout.diskMB + copied * Math.max(0, r.diskMB - checkout.diskMB);
  }
  return (Math.min(t, r.seconds) / r.seconds) * r.diskMB;
}

export const formatSeconds = (s: number) => `${s < 10 ? s.toFixed(2) : s.toFixed(1)} s`;

export const formatMB = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

/** "2.8x" for small ratios, "20x" once it's 10 or more. */
export const ratio = (a: number, b: number) => `${(a / b).toFixed(a / b >= 10 ? 0 : 1)}x`;
