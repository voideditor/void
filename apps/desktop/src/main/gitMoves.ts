import { git } from "./checkpoints";
import { ExecError } from "./children";

/**
 * What a turn's edits count from (turnEdits.ts): its worktree's files as it began, with what git has brought in since. A merge,
 * a pull, a rebase, a reset or another branch checked out changes files too, hundreds at once, to what was committed elsewhere:
 * none of that is the turn's. The log of the worktree's HEAD tells where each took it.
 */

/** HEAD taken by git from one commit to another, in however many steps in a row. What changes between two moves is the turn's. */
interface Move {
  from: string;
  to: string;
}

/** How HEAD's log begins where git brought in what's committed elsewhere. The rest (a commit, a cherry-pick, a revert) is the turn's. */
const BROUGHT = /^(?:merge|pull|rebase|checkout|reset|commit \((?:merge|rebase)\))/;

/** One line of HEAD's log: from the commit `before` to `commit`, and what it says did it. */
interface Step {
  before: string;
  commit: string;
  said: string;
}

/**
 * HEAD's steps since the checkpoint `began` was taken, in order. Its log keeps whole seconds, so of those in the checkpoint's
 * own, the turn's are from the first that left where HEAD was as it was taken (its parent, `head`): a checkout just before
 * isn't the turn's. Where that's none of them (no HEAD then), all of them: one just before has its files in the checkpoint.
 */
async function stepsSince(worktree: string, began: string): Promise<Step[]> {
  const [log, since, head] = await Promise.all([
    git(worktree, ["reflog", "show", "--date=unix", "--format=%gd%x09%H%x09%gs", "HEAD", "--"]),
    git(worktree, ["show", "-s", "--format=%ct", began]).then(Number),
    git(worktree, ["rev-parse", "-q", "--verify", `${began}^`]).catch(() => ""),
  ]);
  const entries = log.split("\n").reverse().map((line) => {
    const [ref = "", commit = "", said = ""] = line.split("\t");
    return { at: Number(/@\{(\d+)\}$/.exec(ref)?.[1] ?? 0), commit, said };
  });
  const second = entries.flatMap(({ at }, i) => (at === since ? [i] : []));
  // Where the checkpoint was taken in its second: before the first of its steps HEAD went on from `head` with, or after the last.
  const from = [...second, (second.at(-1) ?? -1) + 1].find((i) => entries[i - 1]?.commit === head) ?? second[0] ?? 0;
  return entries.flatMap(({ at, commit, said }, i) => {
    const before = entries[i - 1]?.commit;
    return before && before !== commit && (at > since || (at === since && i >= from)) ? [{ before, commit, said }] : [];
  });
}

const isAncestor = (worktree: string, commit: string, of: string) => git(worktree, ["merge-base", "--is-ancestor", commit, of]).then(() => true, () => false);

/**
 * Two commits' files merged by git alone, as a commit: where both changed the same lines, as `first` has them. From `base`, or
 * the last commit they share. (Git 2.43 on: older ones can't without touching the worktree.)
 */
async function merged(worktree: string, first: string, second: string, base?: string): Promise<string> {
  const out = await git(worktree, ["merge-tree", "--write-tree", "-X", "ours", ...(base ? [`--merge-base=${base}`] : []), first, second]).catch((err: unknown) => {
    // Merged all the same, but for a conflict that isn't between lines (a file one changed and the other deleted, which stays).
    if (err instanceof ExecError && err.code === 1) return err.stdout;
    throw err;
  });
  return git(worktree, ["commit-tree", out.split("\n", 1)[0] ?? "", "-m", "Void checkpoint"]);
}

/** A reset back along its own branch takes commits back, the turn's doing: not one back past where git last moved it, which undoes that. */
async function takenBack(worktree: string, { before, commit, said }: Step, last: Move | undefined): Promise<boolean> {
  if (!said.startsWith("reset") || !(await isAncestor(worktree, commit, before))) return false;
  return !last || !(await isAncestor(worktree, commit, last.from));
}

async function movesSince(worktree: string, began: string): Promise<Move[]> {
  const [steps, merging] = await Promise.all([stepsSince(worktree, began), git(worktree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).catch(() => "")]);
  const moves: Move[] = [];
  let going: Move | null = null;
  for (const step of steps) {
    const { before, commit, said } = step;
    if (!BROUGHT.test(said) || (await takenBack(worktree, step, moves.at(-1)))) {
      going = null;
      continue;
    }
    // A merge finished by hand counts as git would have left it alone, so what was resolved or fixed in it is the turn's.
    const byHand = said.startsWith("commit (merge)");
    const to = byHand ? await merged(worktree, before, `${commit}^2`) : commit;
    if (going) going.to = to;
    else {
      going = { from: before, to };
      moves.push(going);
    }
    if (byHand) going = null;
  }
  // One not finished yet: its files are there, HEAD where it was.
  if (merging) moves.push({ from: "HEAD", to: await merged(worktree, "HEAD", merging) });
  return moves;
}

/**
 * The files the edits of a turn begun at the checkpoint `began` count from, as a commit: `start` (that checkpoint, or where the
 * edits it goes on from began), if git moved nothing. Else where git last took HEAD, less what the turn had changed by then:
 * each stretch of its own before a move is taken back out, the last first, as a move can bring it along (a branch it committed
 * to, merged into another). `start` too where git can't work it out.
 */
export async function countedFrom(worktree: string, start: string, began: string): Promise<string> {
  try {
    const moves = await movesSince(worktree, began);
    let from = moves.at(-1)?.to ?? start;
    for (const [i, move] of [...moves.entries()].reverse()) {
      const since = moves[i - 1]?.to ?? start;
      const [had, has] = (await git(worktree, ["rev-parse", `${since}^{tree}`, `${move.from}^{tree}`])).split("\n");
      if (had !== has) from = await merged(worktree, since, from, move.from);
    }
    return from;
  } catch {
    return start;
  }
}
