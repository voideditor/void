import type { ReactNode } from "react";
import type { PrReview } from "../shared/types";
import { api } from "./api";
import { reviewsOf, VerdictIcon } from "./BoardReviewers";
import { STARTERS } from "./prReviewerStarters";
import type { ProjectAgentView } from "./projectAgentActions";
import { ProjectAgentPage } from "./ProjectAgentPage";
import { ProjectAgentModel, ProjectAgentSetup } from "./ProjectAgentSetup";
import { changeReviewer } from "./queries";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { PrReviewerIcon } from "./stateIcons";
import { ago } from "./time";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";

/** A PR reviewer's page (docs/design.md, PR reviewers), as a bot's is: its Reviews, and its Setup, what it checks. Nothing to run here. */
export function PrReviewerPage({ shell, actions, view, crumb }: { shell: Shell; actions: ShellActions; view: ProjectAgentView; crumb: ReactNode }) {
  const { state } = shell;
  const reviewer = state.prReviewers.find((r) => r.id === view.agentId);
  if (!reviewer) return null;
  return (
    <ProjectAgentPage
      shell={shell}
      view={view}
      agent={reviewer}
      crumb={crumb}
      face={<PrReviewerIcon size={14} className="reviewer-icon" aria-hidden />}
      work={{ label: "Reviews", view: <Reviews reviews={reviewsOf(state.prReviews, reviewer)} /> }}
      setup={
        <ProjectAgentSetup key={reviewer.id} kind="reviewer" agent={reviewer} placeholder="What should it check in every pull request?" pickers={<ProjectAgentModel kind="reviewer" agent={reviewer} onOpenSettings={actions.openApiKeys} />}>
          {(instructions) => (
            <>
              {instructions.trim() === "" && <Starters onPick={(starter) => changeReviewer(reviewer.id, starter)} />}
              <EveryPullRequest />
            </>
          )}
        </ProjectAgentSetup>
      }
    />
  );
}

/** Its reviews, newest first: each its verdict, its pull request, what it found and when; clicked, the pull request on GitHub. */
function Reviews({ reviews }: { reviews: PrReview[] }) {
  if (reviews.length === 0) return <EmptyState>No reviews yet</EmptyState>;
  return (
    <div className="kanban-scroll">
      <div className="kanban-tasks session-list">
        {reviews.map((r) => (
          <button key={r.id} type="button" className="list-item review-row" onClick={() => void api.openExternal(r.url).catch(report)}>
            <VerdictIcon state={r.state} />
            <span className="label">{r.title}</span>
            <span className="review-number">#{r.number}</span>
            {r.summary && <span className="list-detail">{r.summary}</span>}
            <span className="list-time">{ago(r.at, true)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** What triggers it, as a bot's triggers are listed: every pull request, nothing to add or change. Nothing runs one yet. */
const EveryPullRequest = () => (
  <section className="triggers" aria-label="Triggers">
    <h2 className="triggers-head">Triggers</h2>
    <div className="trigger" data-trigger="pull-request">
      <PrReviewerIcon size={14} />
      <span className="label">Every pull request, as it’s opened or pushed to</span>
      <span className="list-detail">Not connected yet</span>
    </div>
  </section>
);

/** With nothing written: instructions to start from, each its name; one picked is the reviewer's, yours to change. */
function Starters({ onPick }: { onPick: (starter: { name: string; instructions: string }) => void }) {
  return (
    <div className="starters">
      <p className="list-detail">Start from</p>
      {STARTERS.map((starter) => (
        <button key={starter.name} type="button" className="button small" onClick={() => onPick(starter)}>
          {starter.name}
        </button>
      ))}
    </div>
  );
}
