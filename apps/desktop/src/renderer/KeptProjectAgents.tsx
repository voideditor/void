import type { ReactNode } from "react";
import { BotPage } from "./BotPage";
import { KeptPlace, KeptViews, useKept } from "./kept";
import { PrReviewerPage } from "./PrReviewerPage";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";

/** How many bots' and PR reviewers' pages stay drawn once shown: shown again, one is put back as it was left. */
const KEPT = 4;

/** Bots' (those with no session yet: BotPage) and PR reviewers' pages shown last, each kept as it was left (docs/design.md, As it was left). The one shown goes in the page, in its board's place. */
export function KeptProjectAgents({ shell, actions, crumb }: { shell: Shell; actions: ShellActions; crumb: ReactNode }) {
  const { view, state } = shell;
  const at = view.kind === "bot" || view.kind === "reviewer" ? view : null;
  const { kept, boxes } = useKept(at?.agentId, (id) => state.bots.some((b) => b.id === id) || state.prReviewers.some((r) => r.id === id), KEPT);
  const Page = at?.kind === "reviewer" ? PrReviewerPage : BotPage;
  const page = (id: string) => (at?.agentId === id ? <Page shell={shell} actions={actions} view={at} crumb={crumb} /> : undefined);
  return (
    <>
      {at && <KeptPlace box={boxes.get(at.agentId) ?? null} />}
      <KeptViews kept={kept} boxes={boxes} shown={at?.agentId} view={page} />
    </>
  );
}
