import { useMemo, type ReactNode } from "react";
import type { AppState, Project } from "../shared/types";
import { byPerson, personKey, personName } from "./BoardSections";
import { Find } from "./find/FindBar";
import { boardState, rowsOf, useBoardStatuses, type BoardActions } from "./Kanban";
import { STATUS_EVERY } from "./queries";
import { SessionList } from "./SessionRows";
import type { View } from "./shell";
import { Avatar } from "./ui/Avatar";
import { EmptyState } from "./ui/EmptyState";

/** The rows of `projects`' sessions, and what's read for them, as their board has them: a person's and a bot's page's. */
export function usePageRows(state: AppState, projects: Project[]) {
  const board = useMemo(() => boardState(state), [state]);
  const { statuses, prs } = useBoardStatuses(board, projects, projects.length === 1 ? STATUS_EVERY : false);
  const rows = useMemo(() => rowsOf(board, projects.length === 1 ? "project" : "all", projects, { statuses, prs }), [board, projects, statuses, prs]);
  return { board, rows, statuses };
}

/**
 * A person's page (docs/design.md, A person): what their card on the board opens, all their sessions there, newest written to
 * first, each with every column a session's row has; in the board's project, or, from All projects, in every one.
 */
export function PersonPage({ view, state, actions, crumb }: { view: Extract<View, { kind: "person" }>; state: AppState; actions: BoardActions; crumb: ReactNode }) {
  const { projectId, personId } = view;
  const projects = useMemo(() => (projectId === null ? state.projects : state.projects.filter((p) => p.id === projectId)), [projectId, state.projects]);
  const { board, rows, statuses } = usePageRows(state, projects);
  const person = useMemo(() => byPerson(board, rows).find((p) => personKey(p) === personId), [board, rows, personId]);
  const name = person && personName(person);
  return (
    <div className="person-page" data-person={personId}>
      <header className="bar page-title">
        {crumb}
        {name && <Avatar name={name} />}
        <span className="bar-title">{name ?? "Sessions"}</span>
      </header>
      <Find id={`person:${projectId}:${personId}`} region="main" />
      <SessionList page={`person ${projectId} ${personId}`} state={board} projects={projects} statuses={statuses} actions={actions} from={projectId === null ? "all" : "page"} rows={person?.rows ?? []} empty={<EmptyState>No sessions</EmptyState>} />
    </div>
  );
}
