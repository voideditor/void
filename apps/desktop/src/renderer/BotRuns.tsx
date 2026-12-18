import { useState } from "react";
import type { RepoReviewer, ReviewRun, Thread } from "../shared/types";
import { RunRow, runEntry, type Folds } from "./RunningTab";
import { Caret } from "./ui/Caret";
import { EmptyState } from "./ui/EmptyState";

/** A bot's run, with its task's chat (if it has one) and its title (BotPage's runsOf). */
type BotRun = { run: ReviewRun; chat: Thread | undefined; title: string };
type Commit = { id: string; sha: string; subject: string; runs: BotRun[] };
type Session = { id: string; label: string; commits: Commit[] };

/** How a review came out, said on its row (its verdict's icon before it says it too). */
const RESULT: Record<ReviewRun["review"]["state"], string> = { running: "Reviewing", passed: "Passed", failed: "Failed", canceled: "Canceled", none: "No verdict" };

/** Its runs by session, the one with the latest run first; in each, by commit, newest first. */
function sessionsOf(runs: readonly BotRun[]): Session[] {
  const sessions = new Map<string, Session>();
  for (const one of [...runs].sort((a, b) => b.run.at - a.run.at)) {
    const { task, commit } = one.run;
    const session = sessions.get(task) ?? { id: task, label: `Session: ${one.title}`, commits: [] };
    sessions.set(task, session);
    const id = `${task}\n${commit.sha}`;
    let under = session.commits.find((c) => c.id === id);
    if (!under) {
      under = { id, sha: commit.sha, subject: commit.subject, runs: [] };
      session.commits.push(under);
    }
    under.runs.push(one);
  }
  return [...sessions.values()];
}

/**
 * A bot's Runs, doubly nested (the user's call, Dec 18: "it lists the session, and then it lists the commit, and then it lists
 * the bot. And there's a row for each of them"): each session it reviewed, a heading (Session: its name, how many commits);
 * under it, each of its commits, a heading too (Commit: its short id, its subject); under that, the bot's review of it, a row
 * (its verdict's icon, its robot, Bot: its name, how it came out, when); neither a level in ("the commit/bot isnt tabbed out"). Everything open as it first shows, nothing picked
 * (the user's call); each heading folds what's under it. The one whose Transcript is open picked out; one clicked, its
 * Transcript (BotPage). None yet: Empty.
 */
export function BotRuns({ runs, bots, picked, onPick }: { runs: readonly BotRun[]; bots: RepoReviewer[]; picked: string | undefined; onPick: (id: string) => void }) {
  const [folds, setFolds] = useState<Folds>({});
  if (runs.length === 0) return <EmptyState>No runs yet</EmptyState>;
  const open = (id: string) => folds[id] ?? true;
  const fold = (id: string) => () => setFolds((was) => ({ ...was, [id]: !(was[id] ?? true) }));
  return (
    <div className="messages running-page">
      <div className="messages-inner">
        {sessionsOf(runs).map((session) => (
          <section key={session.id} className="kanban-group running-part" data-part={session.label}>
            <button type="button" className="kanban-heading" aria-expanded={open(session.id)} onClick={fold(session.id)}>
              <Caret open={open(session.id)} />
              <span className="label">{session.label}</span>
              <span className="kanban-count">{session.commits.length}</span>
            </button>
            {open(session.id) && (
              <div className="kanban-rows running-rows">
                {session.commits.map((commit) => (
                  <div key={commit.id} className="running-commit" data-commit={commit.sha}>
                    <button type="button" className="kanban-heading running-commit-heading" aria-expanded={open(commit.id)} onClick={fold(commit.id)}>
                      <Caret open={open(commit.id)} />
                      <span className="label">Commit: {commit.sha.slice(0, 7)}</span>
                      <span className="list-detail">{commit.subject}</span>
                    </button>
                    {open(commit.id) &&
                      commit.runs.map(({ run }) => (
                        <RunRow key={run.id} entry={{ ...runEntry(run, bots), detail: RESULT[run.review.state] }} picked={run.id === picked} onOpen={() => onPick(run.id)} />
                      ))}
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
