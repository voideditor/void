import type { MoveBrief, MovePlan } from "../shared/moves";
import type { AppState } from "../shared/types";
import type { Confirmation } from "./ConfirmDialog";
import { sessionTabsOf } from "./shell";

/**
 * A move's question, asked as it's dropped (docs/design.md, Moving sessions; the user's call, Dec 22: "it should show a modal
 * showing what they are about to do"): what it'd do, in words (where its chats go, who's told; a tab that'd keep working
 * beside another session's chats, that), and as it'd look, each session it changes as its tab bar would be then, its own
 * tab first, the tabs it'd gain lit.
 */

const q = (chat: Pick<MoveBrief, "title">) => `“${chat.title}”`;
/** Names in a sentence: "A", "A and B", "A, B and C". */
const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`);

/** A session's tabs as its bar has them now, its own first, by name: but `but`'s. */
function barOf(state: AppState, session: MoveBrief, but?: string): MoveBrief[] {
  const root = state.threads.find((t) => t.id === session.id);
  const tabs = root ? sessionTabsOf(state, root).map(({ chat }) => ({ id: chat.id, title: chat.title })) : [];
  return [session, ...tabs.filter((t) => t.id !== but)];
}

/** A session as it'd be: its name, then its tabs, its own first, those it'd gain lit (`lit`). Spans: the dialog's words are a paragraph. */
function Strip({ name, tabs, lit }: { name: string; tabs: readonly MoveBrief[]; lit: ReadonlySet<string> }) {
  return (
    <span className="move-strip">
      <span className="move-strip-name">{name}</span>
      <span className="move-tabs">
        {tabs.map((t) => (
          <span key={t.id} className="move-tab" data-new={lit.has(t.id) || undefined}>
            {t.title}
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * Where a tab keeps working as it moves (MovePlan's `beside`), in words, if another session's chats work there too: a move
 * changes no folder (the user's call, Dec 22: where tabs work is "completely independent and unrelated" to whose they are).
 */
function besideWords({ beside }: Extract<MovePlan, { kind: "apart" | "move" }>): string {
  return beside ? ` It keeps working in ${beside.folder}, beside ${list(beside.sessions.map((s) => `${q(s)}'s`))} chats.` : "";
}

/** A session merged into another (planJoin's): its chats that one's tabs. */
function joinQuestion(plan: Extract<MovePlan, { kind: "join" }>, state: AppState): Confirmation {
  const n = plan.moving.length;
  const words = `${n === 1 ? "Its chat becomes a tab" : `Its ${n} chats become tabs`} of ${q(plan.into)}, after its own, and its row leaves the sidebar. Each agent is told in its chat; nothing it's doing stops.`;
  return {
    title: `Merge ${q(plan.from)} into ${q(plan.into)}?`,
    description: (
      <span className="move-preview">
        <span>{words}</span>
        <Strip name={plan.into.title} tabs={[...barOf(state, plan.into), ...plan.moving]} lit={new Set(plan.moving.map((m) => m.id))} />
      </span>
    ),
    action: "Merge",
  };
}

/** A tab a session of its own, or another session's (planMove's). */
function tabQuestion(plan: Extract<MovePlan, { kind: "apart" | "move" }>, state: AppState): Confirmation {
  const { chat, from, into } = plan;
  const project = state.projects.find((p) => p.id === plan.projectId)?.name;
  const staying = plan.staying.length ? ` The agents it started, ${list(plan.staying.map(q))}, stay in ${q(from)}.` : "";
  const where = into ? `a tab of ${q(into)}, after its own` : `a session of its own${project ? `, a row in ${project}` : ""}`;
  // Each session by its own chat's name, as its first tab has it, never Main agent (the user's call, Dec 22).
  const told = into ? `It, ${q(from)} and ${q(into)} are told in their chats.` : `It and ${q(from)} are told in their chats.`;
  const lit = new Set([chat.id]);
  return {
    title: into ? `Move ${q(chat)} to ${q(into)}?` : `Make ${q(chat)} a session of its own?`,
    description: (
      <span className="move-preview">
        <span>{`It leaves ${q(from)} and becomes ${where}.${besideWords(plan)}${staying} ${told}`}</span>
        <Strip name={from.title} tabs={barOf(state, from, chat.id)} lit={lit} />
        {into ? <Strip name={into.title} tabs={[...barOf(state, into), chat]} lit={lit} /> : <Strip name="Its own session" tabs={[chat]} lit={lit} />}
      </span>
    ),
    action: into ? "Move" : "Separate",
  };
}

export const moveQuestion = (plan: MovePlan, state: AppState): Confirmation => (plan.kind === "join" ? joinQuestion(plan, state) : tabQuestion(plan, state));
