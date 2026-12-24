import { Tabs } from "radix-ui";
import { useRef, type ReactNode } from "react";
import type { ProjectAgent } from "../shared/projectAgents";
import { TabItem } from "./ChatTabs";
import { Find } from "./find/FindBar";
import { Kept, useDrawn } from "./kept";
import { pageOf, type ProjectAgentTab, type ProjectAgentView } from "./projectAgentActions";
import type { Shell } from "./shell";
import { useTabScrollbar } from "./tabScrollbar";
import { NameIn } from "./ui/NameIn";

interface PageProps {
  shell: Shell;
  view: ProjectAgentView;
  agent: ProjectAgent;
  crumb: ReactNode;
  /** Before its name. */
  face: ReactNode;
  /** At its title bar's right. */
  facts?: ReactNode;
  /** Its first tab's name, and what's in it. */
  work: { label: string; view: ReactNode };
  setup: ReactNode;
}

/**
 * A bot's page (BotPage), or a PR reviewer's (PrReviewerPage), as docs/design.md has them (A bot, PR reviewers): its crumbs ›
 * its face and name; under it two tabs, what it's done and Setup, each kept as it was left while the other's shown: where it's
 * scrolled, what's half typed.
 */
export function ProjectAgentPage({ shell, view, agent, crumb, face, facts, work, setup }: PageProps) {
  const drawn = useDrawn(view.tab);
  return (
    <div className={`${view.kind}-page`} data-agent={agent.id}>
      <header className="bar page-title">
        {crumb}
        {face}
        <NameIn id={agent.id} className="bar-title" text={agent.name} />
        {facts && <span className="task-facts">{facts}</span>}
      </header>
      <header className="bar main-header">
        <PageTabs first={work.label} tab={view.tab} onPick={(tab) => shell.setView(pageOf(view.kind, agent, tab))} />
      </header>
      <Find id={`${view.kind}:${agent.id}:${view.tab}`} region="main" />
      <Kept ids={drawn} shown={view.tab} view={(tab) => (tab === "work" ? work.view : setup)} />
    </div>
  );
}

/** Its tabs, as a task's are (MainTabs). */
function PageTabs({ first, tab, onPick }: { first: string; tab: ProjectAgentTab; onPick: (tab: ProjectAgentTab) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  const tabs: { value: ProjectAgentTab; label: string }[] = [{ value: "work", label: first }, { value: "setup", label: "Setup" }];
  // Picked from the keyboard (a click picks it as it's clicked: TabItem).
  const picked = (value: string) => {
    const to = tabs.find((t) => t.value === value);
    if (to) onPick(to.value);
  };
  return (
    <Tabs.Root className="main-tabs" value={tab} activationMode="manual" onValueChange={picked}>
      <Tabs.List ref={list} className="main-tab-list" aria-label={`${first} or setup`} {...scrollbar.events}>
        {tabs.map(({ value, label }) => (
          <TabItem key={value} value={value} label={label} selected={value === tab} onPick={() => onPick(value)} />
        ))}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}
