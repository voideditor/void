// The design tokens and components first, so each screen's own styles (imported with it) place them.
import "./tokens.css";
import "./ui.css";
import { QueryClientProvider } from "@tanstack/react-query";
import clsx from "clsx";
import { LucideProvider } from "lucide-react";
import { Tooltip } from "radix-ui";
import { StrictMode, useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { GROUPS_ON, STATUS_FIRST } from "../shared/labels";
import type { SetupState } from "../shared/types";
import { api, on, platform } from "./api";
import { App } from "./App";
import { AppBoundary } from "./AppBoundary";
import { readDrafts } from "./composerDrafts";
import { ConfirmProvider } from "./ConfirmDialog";
import { TeamLimitDialog } from "./TeamLimitDialog";
import { ConnectGitHubProvider } from "./ConnectGitHub";
import { installFreezeLog } from "./freezes";
import { onGettingStarted } from "./gettingStarted";
import { installTextMenu } from "./textMenu";
import { installTextUndo } from "./textUndo";
import { installScrollbars } from "./scroll";
import { accountQuery, agentThreadsQuery, aiSettingsQuery, linkedQuery, queryClient, stateKey, statusQuery } from "./queries";
import { ErrorPopups } from "./ui/ErrorPopups";
import { VoidBraille } from "./ui/VoidBraille";
import { installUserAt } from "./userAt";
import "./styles.css";

document.documentElement.dataset.platform = platform;
// Whether a session's row starts with a tag or its status, on the board and in the sidebar: with neither, no room for one (styles.css).
document.documentElement.toggleAttribute("data-row-icons", GROUPS_ON || STATUS_FIRST);
on("window:full-screen", (full) => document.documentElement.toggleAttribute("data-full-screen", full));
installFreezeLog();
// Show the ring on Tab, and in a newly opened modal until the first pointer press (styles.css).
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") document.documentElement.toggleAttribute("data-tabbing", true);
}, true);
document.addEventListener("pointerdown", () => {
  document.documentElement.removeAttribute("data-tabbing");
  document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')?.toggleAttribute("data-pointer-used", true);
}, true);
// A modal closed (a chat's Delete asked, say) takes the ring away, wherever the focus goes next, till the next Tab (the user's
// call, Dec 22: "after a modal is closed we clear it"). Each is put straight in <body> (Radix's portals, the image viewer's);
// a page (Settings) or a menu isn't one, as styles.css has it.
const MODAL = ':is([role="dialog"], [role="alertdialog"]):not(.page, .menu)';
new MutationObserver((changes) => {
  const closed = changes.some((change) => [...change.removedNodes].some((node) => node instanceof Element && node.matches(MODAL)));
  if (closed) document.documentElement.removeAttribute("data-tabbing");
}).observe(document.body, { childList: true });
// Every text field's undo, a run of typing at a time (textUndo.ts).
installTextUndo();
installTextMenu();
installScrollbars();
installUserAt();
// A press on a bar's empty room (the window's drag area, which the page never hears of) leaves the text field typed in, as
// a press anywhere else does (the user's call, Dec 18: "I'm clicking out of text in header etc and it's not unfocusing").
on("window:drag-pressed", () => {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.matches("textarea, input, [contenteditable='true']")) field.blur();
});
// Plugins' list read again as one connects, fails or wants signing in, whether Plugins is showing or not: read as Settings is
// reached (readSettings), while each was still connecting, it was kept as it was then, Connecting… forever, where they were
// done before Plugins was opened (the user's call, Dec 20: "plugins seem to load forever connecting").
on("plugins:changed", () => void queryClient.invalidateQueries({ queryKey: ["plugins"] }));
// A launch download can finish between the first read and the sidebar mounting.
on("update:changed", (update) => queryClient.setQueryData(["update"], update));

interface Welcome {
  screen: ComponentType<{ state: SetupState; onDone: () => void }>;
  setup: SetupState;
}
const welcomeFor = async (setup: SetupState): Promise<Welcome> => ({ screen: (await import("./welcome/Welcome")).Welcome, setup });

/**
 * What the window shows, read before it's drawn: getting started, while it's needed; else the app's state, once it's known
 * whose (main/boardKnown.ts), however long that takes; the GitHub account, its projects' git status and other agents' chats,
 * and the models (the task box's pickers), each until it's read or fails, for 4s at most; and what's in the input boxes, not
 * sent (composerDrafts.ts), till it's read, never left out. So the window shows with them, nothing popping in after. A null
 * answer is nothing: the checks that load the page alone (e2e/tool-lines.js) give one to any call they don't know.
 */
async function readFirst(): Promise<Welcome | null> {
  const setup = await api.setup();
  // Kept for Settings › Account, whose email and Sign out show with it from its first frame.
  queryClient.setQueryData(["setup"], setup);
  // The rest once it's gone through, for whoever's signed in by then (Boot's open).
  if (setup.needed) return welcomeFor(setup);
  const account = queryClient.prefetchQuery(accountQuery);
  // Prefetch the linked account for the PR pane and New private repo.
  void queryClient.prefetchQuery(linkedQuery);
  // The state asked for first, as before: the settings read after it never hold it up. Afresh: any there is from before a sign-in.
  const stateRead = queryClient.fetchQuery({ queryKey: stateKey, queryFn: () => api.getState(), staleTime: 0 }).catch(() => null);
  // The boards' drafts are the team shown's (composerDrafts.ts draftKey).
  const drafts = readDrafts(stateRead.then((state) => state?.cloud ?? null)).catch((err: unknown) => console.error("Couldn't read the drafts:", err));
  // Settings' values, read now (not waited for), so its rows are all there as it opens, none coming in after.
  const settings: [string, () => Promise<unknown>][] = [
    ["Theme", api.getTheme],
    ["Search engine", api.getSearchEngine],
    ["privacy-mode", api.getPrivacyMode],
    ["cancel-stale-reviews", api.getCancelStaleReviews],
    ["commit-credit", api.getCommitCredit],
    ["project-trust", api.getProjectTrust],
    ["caffeinate", api.getCaffeinate],
    ["notify-asks", () => api.getNotification("asks")],
    ["notify-finished", () => api.getNotification("finished")],
    ["notify-sound", () => api.getNotification("sound")],
    ["Default project location", api.getProjectsFolder],
    ["Default worktree location", api.getWorktreesFolder],
    ["New worktree mode", api.getWorktreeMode],
    // Providers' Add provider: its list there as it opens, not Loading providers… first.
    ["provider-choices", api.providerChoices],
  ];
  for (const [key, get] of settings) void queryClient.prefetchQuery({ queryKey: [key], queryFn: get });
  // An update ready: its button there from the first frame.
  const update = queryClient.prefetchQuery({ queryKey: ["update"], queryFn: () => api.appUpdate() });
  const state = await stateRead;
  // The system prompt as Settings shows it, by the team it's read for (its team's part comes with one).
  void queryClient.prefetchQuery({ queryKey: ["own-system-prompt", state?.cloud.currentTeam ?? null], queryFn: api.ownSystemPrompt });
  const projects = (state?.projects ?? []).flatMap((project) => [queryClient.prefetchQuery(statusQuery(project.id)), queryClient.prefetchQuery(agentThreadsQuery(project.id))]);
  await Promise.race([Promise.all([...projects, account, update, queryClient.prefetchQuery(aiSettingsQuery)]), new Promise((wait) => setTimeout(wait, 4000))]);
  await drafts;
  return null;
}
// Bring rejected startup reads into render so the same boundary handles them.
const startupError = (err: unknown) => err instanceof Error ? err : new Error("Void couldn’t start.", { cause: err });
const reading = readFirst().catch(startupError);

// Once (main.ts waits for it), the frame after next: by then this one's painted.
let windowShown = false;
function showWindow(): void {
  if (windowShown) return;
  windowShown = true;
  let said = false;
  const drawn = () => {
    if (!said) void api.windowDrawn();
    said = true;
  };
  requestAnimationFrame(() => requestAnimationFrame(drawn));
  // On Wayland a window not shown yet is given no frames, so it'd never say so, nor ever show.
  if (platform === "linux") setTimeout(drawn, 250);
}

// The loader fades in only after 300ms (a quick start shows none), then stays 600ms at least, so it never flashes, and
// fades out in 200ms.
const LOADER_AFTER = 300;
const LOADER_AT_LEAST = 600;
const LOADER_FADE = 200;

/**
 * Once what it shows is read, the window showing with it: getting started, till it's done, then the app; signed out of
 * Void (Settings › Account, or by the server), getting started again. Meanwhile, if reading takes a moment, the loader.
 */
function Boot() {
  const [screen, setScreen] = useState<Welcome | "app" | Error | null>(null);
  const [loader, setLoader] = useState<"hidden" | "shown" | "going">("hidden");
  const since = useRef(0);
  const turn = useRef(0);
  /** What's read, once it is; the last asked for alone: signed out while the app's read, it's getting started that shows. */
  const show = useCallback((read: Promise<Welcome | Error | null>) => {
    const mine = ++turn.current;
    void read.then((next) => {
      if (mine === turn.current) setScreen(next ?? "app");
    });
  }, []);
  const load = useCallback(() => {
    since.current = performance.now();
    setLoader("shown");
  }, []);
  // Getting started gone through: the app, once it's read for who's signed in now, the loader up from the same frame.
  const open = useCallback(() => {
    load();
    setScreen(null);
    show(readFirst().catch(startupError));
  }, [load, show]);
  useEffect(() => {
    show(reading);
    return onGettingStarted((setup) => show(welcomeFor(setup).catch(startupError)));
  }, [show]);
  useEffect(() => {
    if (screen || loader !== "hidden") return;
    const later = setTimeout(load, LOADER_AFTER);
    return () => clearTimeout(later);
  }, [screen, loader, load]);
  useEffect(() => {
    if (screen || loader === "shown") showWindow();
    if (!screen || loader === "hidden") return;
    const going = loader === "shown";
    const next = setTimeout(() => setLoader(going ? "going" : "hidden"), going ? Math.max(0, LOADER_AT_LEAST - (performance.now() - since.current)) : LOADER_FADE);
    return () => clearTimeout(next);
  }, [screen, loader]);
  if (screen instanceof Error) throw screen;
  return (
    <>
      {screen === "app" ? <App /> : screen && <screen.screen state={screen.setup} onDone={open} />}
      {loader !== "hidden" && (
        <div className={clsx("loading", loader === "going" && "going")} role="progressbar" aria-label="Loading">
          <div className="loading-main">
            <span className="loading-mark">
              <VoidBraille />
              {/* Only once it's taken a while (ui.css): what's waited for by then is the team, from Void's servers. */}
              <span className="loading-words">Hold on, this is taking longer than usual…</span>
            </span>
          </div>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("root") ?? document.body).render(
  <StrictMode>
    {/* Icons' lines 1.75 wide, finer than lucide's 2; an icon that sets its own keeps it. */}
    <LucideProvider strokeWidth={1.75}>
      <AppBoundary showWindow={showWindow}>
        <QueryClientProvider client={queryClient}>
          {/* Tooltips have nothing to click: closed as soon as the pointer leaves, or one on a hover-only button lingers. Slow to
              show; one shown, the next pointed at within 0.6 s shows at once (the user's call, Dec 22: "once shown when user moves
              to other elements with tooltips, those readily appear"). */}
          <Tooltip.Provider delayDuration={400} skipDelayDuration={600} disableHoverableContent>
            <ConfirmProvider>
              <ConnectGitHubProvider>
                <Boot />
                <TeamLimitDialog />
                <ErrorPopups />
              </ConnectGitHubProvider>
            </ConfirmProvider>
          </Tooltip.Provider>
        </QueryClientProvider>
      </AppBoundary>
    </LucideProvider>
  </StrictMode>,
);
