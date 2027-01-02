import { ChevronDown, Folder } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Project, ProjectSetup } from "../shared/types";
import { home } from "./api";
import { Dropdown } from "./RightClickMenu";
import { report } from "./ui/ErrorPopups";
import { GitHubMark } from "./ui/GitHubMark";
import { Notice } from "./ui/Notice";

/** A folder as the notice says it: the home folder as ~. */
const shown = (folder: string) => (home && (folder === home || folder.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder);

/** The main button's words: Reconnect for a checkout found (Reconnecting… as it connects), else Clone (Cloning…). */
function mainLabel(pending: ProjectSetup | null, found: boolean): string {
  if (found && pending !== "clone-to") return pending === "clone" ? "Reconnecting…" : "Reconnect";
  return pending === "clone" || pending === "clone-to" ? "Cloning…" : "Clone";
}

/** What the notice says under its title: where the checkout was found, or what can be done. */
function setUpDetail({ found, repo }: Project): string {
  if (found) return `Found in ${shown(found.folder)}.`;
  return repo ? "Clone the project or choose its folder." : "Choose the project’s folder.";
}

/**
 * A project whose folder's gone, or a team's not on this computer yet, in its input box's place (docs/design.md, Notice). A
 * checkout of its repository already in the default project location (Project's found) is Reconnect's, connected at once
 * with no click unless the folder was disconnected on purpose (the user's call, Dec 31: "if the folder got disconnected why
 * wouldn't we automatically try the default location to connect it"); else Clone puts one there, or its menu picks one.
 * Only offer Clone when we know the repository.
 */
export function SetUp({ project, onSetUp, inTask }: { project: Project; onSetUp: (id: string, how: ProjectSetup, onStart: () => void) => Promise<void>; inTask?: boolean }) {
  const [pending, setPending] = useState<ProjectSetup | null>(null);
  const active = useRef(false);
  const tried = useRef<string | null>(null);
  const busy = pending !== null;
  const start = useCallback((how: ProjectSetup) => {
    // Ignore duplicate clicks without changing either button while the native picker is open.
    if (active.current) return;
    active.current = true;
    void onSetUp(project.id, how, () => setPending(how)).catch(report).finally(() => {
      active.current = false;
      setPending(null);
    });
  }, [onSetUp, project.id]);
  // Found, connected as Clone would (it reuses the checkout there), before the notice is first drawn: once for each folder found.
  const auto = project.found?.auto ? project.found.folder : null;
  useLayoutEffect(() => {
    if (!auto || tried.current === auto) return;
    tried.current = auto;
    start("clone");
  }, [auto, start]);
  return (
    <div className={inTask ? "thread-composer set-up" : "new-chat set-up"}>
      <div className="new-chat-box">
        <Notice label="Set up" icon={project.repo ? <GitHubMark /> : <Folder />} title="Folder disconnected" detail={setUpDetail(project)}>
          {project.repo ? (
            <div className="split-button">
              <button type="button" className="button primary" disabled={busy} onClick={() => start("clone")}>
                {mainLabel(pending, project.found !== undefined)}
              </button>
              <Dropdown
                align="end"
                disabled={busy}
                entries={[
                  { label: "Choose existing folder…", key: "e", run: () => start("folder") },
                  { label: "Clone to folder…", key: "c", run: () => start("clone-to") },
                ]}
                trigger={
                  <button type="button" className="button primary" aria-label="Project folder options">
                    <ChevronDown size={12} />
                  </button>
                }
              />
            </div>
          ) : (
            <button type="button" className="button primary" disabled={busy} onClick={() => start("folder")}>
              Choose folder…
            </button>
          )}
        </Notice>
      </div>
    </div>
  );
}
