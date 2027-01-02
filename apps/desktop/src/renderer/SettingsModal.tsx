import { Archive, Bell, Blocks, BookOpen, Brain, FolderPlus, Info, KeyRound, PanelRight, ScrollText, Settings2, SlidersHorizontal, Trash2, UserRound, UsersRound, Variable } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { lazyWithPreload } from "react-lazy-with-preload";
import { NO_PROJECT, type AppState, type PluginIcons } from "../shared/types";
import { takeDeleteLight } from "./ui/light";
import { api } from "./api";
import { queryClient } from "./queries";
import { AccountSettings } from "./settings/AccountSettings";
import { archiveLists, type ArchiveActions } from "./settings/Archives";
import { ChatSettings, ProviderSettings } from "./settings/AiSettings";
import { AppearanceSettings, BrowserSettings, CaffeinateSettings, CommitCreditSetting, NotificationSettings, PrivacySettings, ProjectTrustSetting, ReviewSettings, TeammateSettings, UpdateSettings, WorktreeModeSetting } from "./settings/ConfigurationSettings";
import { DeleteProject, knowledgeScope, MemorySetting, noMemoriesWhy, ProjectGeneralSettings, SettingScope, type ProjectListActions, type ProjectSettingsProps } from "./settings/ProjectSettings";
import { ProjectSkills } from "./settings/ProjectSkills";
import { ProjectsSettings } from "./settings/ProjectsSettings";
import { ProjectKeys } from "./settings/SavedKeys";
import { SettingsPages, SettingsScroll, showFocused, showLit, type Part, type Section } from "./settings/SettingsPages";
import { TeamsSettings } from "./settings/ShareSettings";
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
export type SettingsSection = "account" | "share" | "projects" | "providers" | "plugins" | "configurations" | "notifications" | "internal-prompts" | "archived" | "sessions" | "about";
type ProjectSection = "general" | "env-vars" | "memories" | "skills" | "delete";

/**
 * Where a link goes (SettingsLink): its section, and the part it points at there (Part), brought in sight where it's out of
 * it. What it asks for is ready there, not a ring round it (the user's call, Dec 31: "we way overuse that"): Add provider's
 * list open, its search focused (ProviderSettings); New team's field, focused (CreateTeam); a coding agent's Sign in, focused
 * (its row's, or its form's, opened, where it has none). A team's members show its card from its name; billing's return from
 * the web, its plan, the plan itself saying what came of it. A project's menus' Project settings, its row in Team's list, in
 * its middle, lit, which opens them.
 */
function placeOf(link: SettingsLink): { section: SettingsSection; part: Part } {
  switch (link.to) {
    case "team-billing":
      return { section: "share", part: { selector: ".team-settings .setting-plan" } };
    case "team-members":
      return { section: "share", part: { selector: `.team-settings[data-team="${CSS.escape(link.teamId)}"]` } };
    case "team-project":
      // Its whole row lit, not only its name (the user's call, Dec 20: "it should blink the whole row"), as it was (Dec 31:
      // "it should do what it did before with shwing the outline on the project in settings").
      return { section: "share", part: { selector: `.team-projects[data-current] .team-project-row:has(> [data-project-id="${CSS.escape(link.projectId)}"])`, lit: true } };
    case "new-team":
      return { section: "share", part: { selector: ".share-new" } };
    case "add-provider":
      return { section: "providers", part: { selector: ".connect-list" } };
    case "sign-in": {
      // By its account's title, or, as the agent itself says it, by its name: the first of its that's lost.
      const agent = CSS.escape(link.agent);
      const row = `.provider-row[data-sign-in="${agent}"] > .button.primary, .provider-row[data-agent="${agent}"][data-sign-in] > .button.primary`;
      return { section: "providers", part: { selector: `${row}, form[aria-label="Connect ${agent}"] .connect-buttons > .button, .connect-list .command-input`, focus: true } };
    }
  }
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
  // A link to Providers opens what it asks for there: their list, or a coding agent's Sign in.
  const providersLink = at.link?.to === "add-provider" || at.link?.to === "sign-in" ? at.link : null;
  // Don't build the session tree on every app update while Settings is closed.
  const sections = open ? sectionsOf(state, actions, <ProviderSettings onUnsavedChange={setUnsaved} onEscapeChange={onEscapeChange} link={providersLink} />, at.link?.to === "new-team" ? at.link : null) : [];
  return (
    // Back, the header × and Escape all respect an unsaved sign-in.
    <Dialog.Root open={open} onOpenChange={(next) => (next || !unsaved ? onOpenChange(next) : onSectionChange("providers"))}>
      <Dialog.Portal>
        <Dialog.Content
          className="page settings"
          aria-describedby={undefined}
          style={open ? pageStyle() : undefined}
          onEscapeKeyDown={(e) => {
            // Taken by a field for itself (a name typed: useOwnEscape), it steps nothing back either; nor a provider's form left
            // on its page, out of sight, while another's shown.
            if (e.defaultPrevented || !stepBack.current || at.section !== "providers") return;
            e.preventDefault();
            stepBack.current();
          }}
        >
          <VisuallyHidden.Root asChild><Dialog.Title>Settings</Dialog.Title></VisuallyHidden.Root>
          <SettingsPages findId="settings" sections={sections} shown={at.section} part={at.part} onShownChange={onSectionChange} unsaved={unsaved} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * A project's settings, a page of their own, opened from its row in Settings › Team's list (where its menus' Project settings
 * go, the row lit), over Settings, kept as it was (its scroll, forms half done), Back to that list, its row lit (the user's
 * call, Dec 31: "when you click back, you can show the indicator on it"); from its menus' Delete project…, alone, at its end.
 */
export function ProjectSettingsPage({ project, cloud, onClose, onDelete, ...props }: ProjectSettingsProps & { cloud: AppState["cloud"]; onClose: () => void; onDelete?: (() => void) | undefined }) {
  // Opened from its menu's Delete project…: at its end, where Delete project is (the user's call, Dec 20: delete "in that
  // project's settings and at the bottom"), what it asks already open over them, as a … says it will be; cancelled, there.
  const [deleting] = useState(() => !!onDelete && takeDeleteLight(project.id));
  const [shown, setShown] = useState<ProjectSection>(deleting ? "delete" : "general");
  const asked = useRef(false);
  useEffect(() => {
    if (!deleting || asked.current) return;
    asked.current = true;
    onDelete?.();
  }, [deleting, onDelete]);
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
      id: "env-vars", label: "Environment", icon: Variable, content: <ProjectKeys project={project} cloud={cloud} />,
      ...(!project.teamScope && { heading: <>Environment<SettingScope scope="local" /></> }),
    },
    {
      id: "memories", label: "Memories", icon: Brain,
      content: <MemorySetting key={scope ? `${scope.teamId}/${scope.userId}/${project.id}` : "unavailable"} scope={scope} why={noMemoriesWhy(project, cloud)} shared={!!(project.teamScope || project.remote)} never={project.id === NO_PROJECT} />,
    },
    // Its skills, every agent of it gets (docs/design.md, Skills): its team's, kept on its server as its memories are; or, on no
    // team's list, this computer's, said after its name as Environment's are.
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
            // Back to Settings › Team's list it was opened from (the same project, No project included, can be under several
            // teams: the current one's): its row there, lit, the focus on it.
            const link = document.querySelector<HTMLButtonElement>(`.page.settings .team-projects[data-current] [data-project-id="${CSS.escape(project.id)}"]`);
            if (!link) return;
            event.preventDefault();
            showLit(link.closest<HTMLElement>(".team-project-row") ?? link);
            link.focus({ preventScroll: true });
          }}
        >
          <VisuallyHidden.Root asChild><Dialog.Title>Project settings for {project.name}</Dialog.Title></VisuallyHidden.Root>
          <SettingsScroll findId={`project-settings:${project.id}`} sections={sections} shown={shown} part={deleting && shown === "delete" ? DELETE_PART : null} onShownChange={setShown} unsaved={false} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Its menu's Delete project…: the card it's in. */
const DELETE_PART: Part = { selector: ".setting" };

/** Every section, in order. `newTeam`, a link to Team's New team (its field opened: CreateTeam). */
function sectionsOf(state: AppState, actions: SettingsActions, providers: ReactNode, newTeam: SettingsLink | null): Section<SettingsSection>[] {
  const { chats, sessions } = archiveLists(state, actions);
  return [
    { id: "account", label: "Account", icon: UserRound, content: <AccountSettings me={state.cloud.me?.name ?? null} /> },
    { id: "share", label: "Team", icon: UsersRound, bare: true, content: (
      <>
        <div className="settings-card"><TeammateSettings account={state.cloud.me?.id} /></div>
        <TeamsSettings cloud={state.cloud} projects={state.projects} actions={actions} show={showFocused} newTeam={newTeam} />
      </>
    ) },
    { id: "projects", label: "New projects", icon: FolderPlus, apart: true, content: <ProjectsSettings /> },
    { id: "providers", label: "Providers", icon: KeyRound, content: providers },
    { id: "configurations", label: "Toggles", icon: SlidersHorizontal, content: <><AppearanceSettings /><ChatSettings /><WorktreeModeSetting /><ReviewSettings /><CommitCreditSetting /><ProjectTrustSetting /><CaffeinateSettings /><BrowserSettings /><PrivacySettings /></> },
    { id: "notifications", label: "Notifications", icon: Bell, content: <NotificationSettings /> },
    { id: "internal-prompts", label: "Internal prompts", icon: ScrollText, content: <InternalPromptsSettings /> },
    { id: "sessions", label: "Archived sessions", icon: Archive, apart: true, ...sessions },
    { id: "archived", label: "Archived sidebar items", icon: PanelRight, ...chats },
    { id: "plugins", label: "Plugins", icon: Blocks, apart: true, bare: true, content: <Suspense fallback={null}><PluginsPage /></Suspense> },
    { id: "about", label: "About", icon: Info, apart: true, content: <UpdateSettings /> },
  ];
}
