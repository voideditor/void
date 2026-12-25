import { Archive, ArrowLeft, Blocks, BookOpen, Brain, FolderPlus, Import, Info, KeyRound, NotebookPen, PanelRight, ScrollText, Settings2, SlidersHorizontal, Trash2, UserRound, UsersRound, Variable, type LucideIcon } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { Suspense, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { lazyWithPreload } from "react-lazy-with-preload";
import type { AppState, PluginIcons } from "../shared/types";
import { light, takeDeleteLight } from "./ui/light";
import { api } from "./api";
import { Find } from "./find/FindBar";
import { importScanQuery } from "./imports/ImportList";
import { queryClient } from "./queries";
import { AccountSettings } from "./settings/AccountSettings";
import { archiveLists, type ArchiveActions } from "./settings/Archives";
import { ChatSettings, ProviderSettings } from "./settings/AiSettings";
import { AppearanceSettings, BrowserSettings, CaffeinateSettings, CommitCreditSetting, PrivacySettings, ReviewSettings, TeammateSettings, UpdateSettings, WorktreeModeSetting } from "./settings/ConfigurationSettings";
import { DeleteProject, knowledgeScope, MemorySetting, ProjectGeneralSettings, SettingScope, type ProjectListActions, type ProjectSettingsProps } from "./settings/ProjectSettings";
import { ProjectSkills } from "./settings/ProjectSkills";
import { ProjectsSettings } from "./settings/ProjectsSettings";
import { ProjectKeys } from "./settings/SavedKeys";
import { TeamsSettings } from "./settings/ShareSettings";
import { ImportSettings } from "./settings/ImportSettings";
import { InstructionsSettings } from "./settings/InstructionsSettings";
import { InternalPromptsSettings } from "./settings/InternalPromptsSettings";
import type { SettingsLink } from "./settingsLinks";
import { Tip } from "./Tip";

declare module "react" {
  interface CSSProperties {
    "--page-nav-width"?: string;
  }
}

// Loaded once the window's first idle, so Settings' Plugins draws with the rest the first time it opens (`lazy` alone draws it
// a moment after, its section blank meanwhile).
const PluginsPage = lazyWithPreload(() => import("./plugins/PluginsPage").then((m) => ({ default: m.PluginsPage })));
requestIdleCallback(() => void PluginsPage.preload());

/** Plugins' logos (theirs, read by the app; not a bundled one's, "logo:"), as Plugins shows them: theirs from its first frame. */
const readLogos = (all: PluginIcons[]) =>
  Promise.allSettled(
    all
      .flatMap(({ icon, iconDark }) => [icon, iconDark])
      .filter((url): url is string => !!url && !url.startsWith("logo:"))
      .map((url) => queryClient.prefetchQuery({ queryKey: ["plugin-logo", url], queryFn: () => api.pluginIcon(url) })),
  );

/**
 * What Settings reads that isn't read as the window opens (main.tsx): Plugins' (those added, which it connects to; those in the
 * user's other apps; the curated ones; their logos), read as Settings is reached (its row pointed at), so it opens whole
 * (whenSettingsRead).
 */
export function readSettings() {
  // Each account's plan's use, read again: shown as last read meanwhile, its numbers changing where they are. Never waited on:
  // even asking takes a frame or two, which Settings would open late by.
  void api.readUsage().catch(() => {});
  return Promise.allSettled([
    PluginsPage.preload(),
    queryClient.fetchQuery({ queryKey: ["plugins"], queryFn: api.plugins }).then(readLogos),
    queryClient.prefetchQuery({ queryKey: ["plugins-importable"], queryFn: api.importableServers }),
    // Your work in other apps, to bring over (Import), and your instructions for every project.
    queryClient.prefetchQuery(importScanQuery),
    queryClient.prefetchQuery({ queryKey: ["instructions"], queryFn: () => api.getInstructions() }),
    queryClient
      .fetchInfiniteQuery({ queryKey: ["plugins-registry", ""], queryFn: ({ pageParam }: { pageParam: string | null }) => api.pluginRegistry("", pageParam), initialPageParam: null })
      .then((list) => readLogos(list.pages.flatMap((page) => page.servers))),
  ]);
}

/** `open` (Settings shown) once it's read (as it mostly is by then: readSettings, and `also`); not waiting long for a slow read. */
export function whenSettingsRead(open: () => void, also?: Promise<unknown>): void {
  void Promise.race([Promise.allSettled([readSettings(), also]), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(open));
}

/** Settings' sections (sectionsOf). */
export type SettingsSection = "account" | "share" | "projects" | "import" | "providers" | "instructions" | "plugins" | "configurations" | "internal-prompts" | "archived" | "sessions" | "about";
type ProjectSection = "general" | "env-vars" | "memories" | "skills" | "delete";

/**
 * Where a link goes (SettingsLink): its section, and the part it points at there, which is shown in the page's middle and lit
 * (Lit: ui.css's `[data-linked]`): the button it asks to press. Providers' Add a provider is its list's search while the list's
 * open. A coding agent's Sign in is its row's, where that has one, else its form's; the list's search, with no such agent to
 * connect.
 */
function placeOf(link: SettingsLink): { section: SettingsSection; part: string } {
  switch (link.to) {
    case "team-billing":
      return { section: "share", part: ".team-settings .setting-plan" };
    case "team-members":
      return { section: "share", part: `.team-settings[data-team="${CSS.escape(link.teamId)}"] .share-owner` };
    case "team-project":
      // Its whole row lit, not only its name (the user's call, Dec 20: "it should blink the whole row").
      return { section: "share", part: `.team-projects[data-current] .team-project-row:has(> [data-project-id="${CSS.escape(link.projectId)}"])` };
    case "new-team":
      return { section: "share", part: ".share-new .button" };
    case "add-provider":
      return { section: "providers", part: ".connect-another, .connect-list .command-input" };
    case "sign-in": {
      // By its account's title, or, as the agent itself says it, by its name: the first of its that's lost.
      const agent = CSS.escape(link.agent);
      const row = `.provider-row[data-sign-in="${agent}"] > .button.primary, .provider-row[data-agent="${agent}"][data-sign-in] > .button.primary`;
      return { section: "providers", part: `${row}, form[aria-label="Connect ${agent}"] .connect-buttons > .button, .connect-list .command-input` };
    }
  }
}

interface Section<Id extends string = SettingsSection> {
  id: Id;
  heading?: ReactNode;
  headingClass?: string;
  label: string;
  /** Its mark before its name in the nav, as a sidebar row's (the redesign's, Dec 20: its nav's icons). */
  icon: LucideIcon;
  /** The first of a group of them in the nav: a little room over it. */
  apart?: boolean;
  /** Its own cards (Team's teams, Plugins' groups): its settings not put in one. */
  bare?: boolean;
  /** At the right of its title (the two archives’ Delete all). */
  action?: ReactNode;
  /** Not in the nav and no title of its own: Project settings' last, Delete project. */
  unlisted?: boolean;
  content: ReactNode;
}

type SettingsActions = ProjectListActions & ArchiveActions;

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The section shown; or a link followed, till it's shown (then its section). */
  section: SettingsSection | SettingsLink;
  onSectionChange: (section: SettingsSection) => void;
  state: AppState;
  actions: SettingsActions;
}

// Keep both pages aligned with the sidebar underneath them.
function pageStyle() {
  const sidebar = document.querySelector<HTMLElement>(".sidebar")?.getBoundingClientRect().width;
  return sidebar ? { "--page-nav-width": `${Math.round(sidebar)}px` } : undefined;
}

export function SettingsModal({ open, onOpenChange, section, onSectionChange, state, actions }: SettingsModalProps) {
  // A provider's sign-in typed but not connected: until it's connected or cancelled, Settings can't close.
  const [unsaved, setUnsaved] = useState(false);
  // While a provider's being connected, what Escape does instead of closing Settings: a step back out of that.
  const stepBack = useRef<(() => void) | null>(null);
  const onEscapeChange = useCallback((escape: (() => void) | null) => void (stepBack.current = escape), []);
  const at = typeof section === "string" ? { section, part: null, link: null } : { ...placeOf(section), link: section };
  // A link to a coding agent's Sign in opens its form there.
  const signIn = at.link?.to === "sign-in" ? at.link : null;
  // Don't build the session tree on every app update while Settings is closed.
  const sections = open ? sectionsOf(state, actions, <ProviderSettings onUnsavedChange={setUnsaved} onEscapeChange={onEscapeChange} signIn={signIn} />) : [];
  return (
    // Back, the header × and Escape all respect an unsaved sign-in.
    <Dialog.Root open={open} onOpenChange={(next) => (next || !unsaved ? onOpenChange(next) : onSectionChange("providers"))}>
      <Dialog.Portal>
        <Dialog.Content
          className="page settings"
          aria-describedby={undefined}
          style={open ? pageStyle() : undefined}
          onEscapeKeyDown={(e) => {
            // Taken by a field for itself (a name typed: useOwnEscape), it steps nothing back either.
            if (e.defaultPrevented || !stepBack.current) return;
            e.preventDefault();
            stepBack.current();
          }}
        >
          <VisuallyHidden.Root asChild><Dialog.Title>Settings</Dialog.Title></VisuallyHidden.Root>
          <SettingsPage findId="settings" sections={sections} shown={at.section} part={at.part} onShownChange={onSectionChange} unsaved={unsaved} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Keep Settings mounted when following a project link, including its scroll position and unfinished forms. */
export function ProjectSettingsPage({ project, cloud, onClose, onDelete, ...props }: ProjectSettingsProps & { cloud: AppState["cloud"]; onClose: () => void; onDelete?: (() => void) | undefined }) {
  // Opened from its menu's Delete project…: at its end, Delete project lit (the user's call, Dec 20: delete "in that project's
  // settings and at the bottom").
  const [deleting] = useState(() => !!onDelete && takeDeleteLight(project.id));
  const [shown, setShown] = useState<ProjectSection>(deleting ? "delete" : "general");
  const scope = knowledgeScope(project, cloud);
  const sections: Section<ProjectSection>[] = [
    {
      id: "general",
      label: "General",
      icon: Settings2,
      headingClass: "settings-heading project-settings-title",
      heading: <Tip label={project.name} cut><span className="label">{project.name}</span></Tip>,
      content: <ProjectGeneralSettings project={project} {...props} />,
    },
    // Who they're for (a project not shared: only you), just after its name, as every row's is after its name (the user's call,
    // Dec 20: "HAVE CONSISTENCY"); a shared project's each say theirs.
    {
      id: "env-vars", label: "Environment variables", icon: Variable, content: <ProjectKeys project={project} cloud={cloud} />,
      ...(!project.teamScope && { heading: <>Environment variables<SettingScope scope="local" /></> }),
    },
    {
      id: "memories", label: "Memories", icon: Brain,
      content: <MemorySetting key={scope ? `${scope.teamId}/${scope.userId}/${project.id}` : "unavailable"} scope={scope} />,
    },
    // Its skills, every agent of it gets (docs/design.md, Skills): its team's, kept on its server as its memories are; or, on no
    // team's list, this computer's, said after its name as Environment variables' are.
    {
      id: "skills", label: "Skills", icon: BookOpen, bare: true,
      ...(scope?.teamId === null && { heading: <>Skills<SettingScope scope="local" /></> }),
      content: <ProjectSkills key={scope ? `${scope.teamId}/${scope.userId}/${project.id}` : "unavailable"} scope={scope} />,
    },
    // Last, its own card, under no title, in no nav: Delete project.
    ...(onDelete ? [{ id: "delete" as const, label: "Delete project", icon: Trash2, unlisted: true, content: <DeleteProject onDelete={onDelete} /> }] : []),
  ];
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Content
          className="page project-settings"
          aria-describedby={undefined}
          style={pageStyle()}
          onCloseAutoFocus={(event) => {
            // The same project (including No project) can appear under several teams.
            const view = document.querySelector<HTMLElement>(".page.settings .settings-page");
            const link = view?.querySelector<HTMLButtonElement>(`.team-projects[data-current] [data-project-id="${CSS.escape(project.id)}"]`);
            if (!view || !link || !inSight(view, link)) return;
            event.preventDefault();
            link.focus({ preventScroll: true });
          }}
        >
          <VisuallyHidden.Root asChild><Dialog.Title>Project settings for {project.name}</Dialog.Title></VisuallyHidden.Root>
          <SettingsPage findId={`project-settings:${project.id}`} sections={sections} shown={shown} part={deleting && shown === "delete" ? ".setting" : null} onShownChange={setShown} unsaved={false} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Back, Settings' one way out but Escape: no × (the user's call, Dec 19: "there shouldnt be an x button in settings"). */
function SettingsExit({ unsaved }: { unsaved: boolean }) {
  const exit = (
    <Dialog.Close asChild>
      <button type="button" className="page-back" aria-disabled={unsaved || undefined}>
        <ArrowLeft size={14} />
        <span className="label">Back</span>
      </button>
    </Dialog.Close>
  );
  return unsaved ? <Tip label="Save or cancel first">{exit}</Tip> : exit;
}

/** Every section, in order. */
function sectionsOf(state: AppState, actions: SettingsActions, providers: ReactNode): Section[] {
  const { chats, sessions } = archiveLists(state, actions);
  return [
    { id: "account", label: "Account", icon: UserRound, content: <AccountSettings me={state.cloud.me?.name ?? null} /> },
    { id: "share", label: "Team", icon: UsersRound, bare: true, content: (
      <>
        <div className="settings-card"><TeammateSettings account={state.cloud.me?.id} /></div>
        <TeamsSettings cloud={state.cloud} projects={state.projects} actions={actions} show={showLit} />
      </>
    ) },
    { id: "projects", label: "New projects", icon: FolderPlus, apart: true, content: <ProjectsSettings /> },
    // Your work in other apps, to bring over (docs/design.md, Your work): its own cards, its Import at its title's right.
    { id: "import", label: "Import", icon: Import, bare: true, content: <ImportSettings /> },
    { id: "providers", label: "Providers", icon: KeyRound, content: providers },
    { id: "instructions", label: "Instructions", icon: NotebookPen, content: <InstructionsSettings /> },
    { id: "configurations", label: "Toggles", icon: SlidersHorizontal, content: <><AppearanceSettings /><ChatSettings /><WorktreeModeSetting /><ReviewSettings /><CommitCreditSetting /><CaffeinateSettings /><BrowserSettings /><PrivacySettings /></> },
    { id: "internal-prompts", label: "Internal prompts", icon: ScrollText, content: <InternalPromptsSettings /> },
    { id: "sessions", label: "Archived sessions", icon: Archive, apart: true, ...sessions },
    { id: "archived", label: "Archived sidebar items", icon: PanelRight, ...chats },
    { id: "plugins", label: "Plugins", icon: Blocks, apart: true, bare: true, content: <Suspense fallback={null}><PluginsPage /></Suspense> },
    { id: "about", label: "About", icon: Info, apart: true, content: <UpdateSettings /> },
  ];
}

/** A section: its title (and what's at its right: Delete all), then its settings in a card, as Grok Build's are (the user's
 * call, Dec 20); Team's and Plugins' cards their own. */
function SectionView<Id extends string>({ section: s, state }: { section: Section<Id>; state: string | undefined }) {
  return (
    <section className="settings-section" data-section={s.id} data-state={state} aria-label={s.label}>
      {!s.unlisted && <h2 className={s.headingClass ?? "settings-heading"}>{s.heading ?? s.label}</h2>}
      {s.action && <div className="settings-heading-action">{s.action}</div>}
      {s.bare ? s.content : <div className="settings-card">{s.content}</div>}
    </section>
  );
}

/** Where the line that picks the section in view is, down the page: a divider's height (ui.css's .divider). */
const LINE = 36;

const sectionAt = (view: HTMLElement, id: string) => view.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
const topOf = (view: HTMLElement, el: HTMLElement) => el.getBoundingClientRect().top - view.getBoundingClientRect().top;
const middleOf = (el: HTMLElement) => {
  const box = el.getBoundingClientRect();
  return box.top + box.height / 2;
};

/** Whether `el` is all in `view`'s sight, clear of its fades (its scroll padding: docs/design.md, Nothing under a fade). */
function inSight(view: HTMLElement, el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  const style = getComputedStyle(view);
  return box.top >= port.top + (parseFloat(style.scrollPaddingTop) || 0) && box.bottom <= port.bottom - (parseFloat(style.scrollPaddingBottom) || 0);
}

/**
 * `el`, in Settings' page, shown as what a link points at is (Lit): out of sight, its middle brought to the page's middle
 * (as near as the page scrolls; at once), and lit. Team's Add a member's: its team's invite link.
 */
function showLit(el: HTMLElement) {
  const view = el.closest<HTMLElement>(".settings-page");
  if (view && !inSight(view, el)) view.scrollTop += middleOf(el) - middleOf(view);
  light(el);
}

/** The section across the line: the last whose top is above it; once scrolled to the end, the last. */
function sectionAcross<Id extends string>(view: HTMLElement, sections: Section<Id>[]) {
  const end = view.scrollTop >= view.scrollHeight - view.clientHeight - 1;
  const line = view.getBoundingClientRect().top + (end ? view.clientHeight : LINE);
  return sections.filter((s) => (sectionAt(view, s.id)?.getBoundingClientRect().top ?? Infinity) < line).at(-1)?.id ?? sections.at(0)?.id;
}

/**
 * Every section, one under the other in a page that scrolls, beside a column of them, the one in view
 * chosen. Choosing one scrolls to it, as does showing one (as Settings opens), and it stays chosen until the page is
 * scrolled from there. `part`, a part of the one shown that a link points at (placeOf): its middle at the page's middle, or as
 * near as the page scrolls, and lit as it's there (it may come once its section's read).
 */
function SettingsPage<Id extends string>({ findId, sections, shown, part, onShownChange, unsaved }: { findId: string; sections: Section<Id>[]; shown: Id; part: string | null; onShownChange: (section: Id) => void; unsaved: boolean }) {
  const page = useRef<HTMLDivElement>(null);
  const inView = useRef<Id | null>(null);
  // The one last scrolled to here, where that left it in the view and down the page: while it's still there, it stays chosen
  // (the last few can't reach the page's top, where the one in view would be another).
  const scrolledTo = useRef<{ id: Id; part: string | null; top: number; at: number } | null>(null);
  // And it's kept there as the sections over it change height (still loading), until something's done in the page.
  const keeping = useRef(false);
  // The part a link points at, till it's lit.
  const toLight = useRef<string | null>(null);
  // A section: its top just under the page's top fade (the page's scroll padding, styles.css). A part a link points at: its
  // middle at the page's middle, as near as the page scrolls.
  const scrollTo = (id: Id, within: string | null = null) => {
    const view = page.current;
    const target = view && sectionAt(view, id);
    if (!view || !target) return;
    inView.current = id;
    const shownPart = within ? target.querySelector<HTMLElement>(within) : null;
    view.scrollTop += shownPart ? middleOf(shownPart) - middleOf(view) : topOf(view, target) - (parseFloat(getComputedStyle(view).scrollPaddingTop) || 0);
    if (shownPart && toLight.current === within) toLight.current = light(shownPart);
    scrolledTo.current = { id, part: within, top: topOf(view, target), at: topOf(view, target) + view.scrollTop };
    keeping.current = true;
  };
  useLayoutEffect(() => {
    if (shown === inView.current && !part) return;
    toLight.current = part;
    scrollTo(shown, part);
    // Shown, it's the section's own again: opened again, Settings shows the section's top.
    if (part) onShownChange(shown);
  }, [shown, part, onShownChange]);
  const ids = sections.map((s) => s.id).join("\n");
  useLayoutEffect(() => {
    const view = page.current;
    if (!view) return;
    const keep = new ResizeObserver(() => keeping.current && scrolledTo.current && scrollTo(scrolledTo.current.id, scrolledTo.current.part));
    for (const el of view.querySelectorAll("[data-section]")) keep.observe(el);
    return () => keep.disconnect();
  }, [ids]);
  // The one chosen as it's scrolled: the one across the line (sectionAcross).
  const onScroll = () => {
    const view = page.current;
    if (!view) return;
    const to = scrolledTo.current;
    const pinned = to && sectionAt(view, to.id);
    if (to && pinned) {
      // Moved down the page with nothing done in it: what's over it grew as it loaded (and the browser, keeping its place,
      // scrolled): put back, still chosen.
      if (keeping.current && Math.abs(topOf(view, pinned) + view.scrollTop - to.at) >= 1) return scrollTo(to.id, to.part);
      if (Math.abs(topOf(view, pinned) - to.top) < 1) return;
    }
    scrolledTo.current = null;
    const current = sectionAcross(view, listed);
    if (!current || current === inView.current) return;
    inView.current = current;
    onShownChange(current);
  };
  const stopKeeping = () => (keeping.current = false);
  const choose = (id: Id) => {
    scrollTo(id);
    onShownChange(id);
  };
  const state = (id: Id) => (id === shown ? "active" : "inactive");
  const listed = sections.filter((s) => !s.unlisted);

  return (
    <>
      <nav className="page-nav settings-nav" aria-label="Sections">
        <div className="titlebar" />
        {/* Back atop its sections (the user's call, Dec 19: "shouldnt Back be in the sidebar not the top bar?"). */}
        <SettingsExit unsaved={unsaved} />
        {listed.map((s) => (
          <button key={s.id} type="button" className="settings-nav-item" data-apart={s.apart || undefined} data-state={state(s.id)} aria-current={s.id === shown || undefined} onClick={() => choose(s.id)}>
            <s.icon size={14} />
            <span className="label">{s.label}</span>
          </button>
        ))}
      </nav>
      <div className="page-main" onPointerDown={stopKeeping} onKeyDown={stopKeeping} onWheel={stopKeeping}>
        <div className="titlebar" />
        <Find id={findId} region="main" />
        <div className="settings-page" ref={page} onScroll={onScroll}>
          {sections.map((s) => <SectionView key={s.id} section={s} state={state(s.id)} />)}
        </div>
      </div>
    </>
  );
}
