import { ChevronDown, Folder } from "lucide-react";
import { useRef, useState } from "react";
import type { Project, ProjectSetup } from "../shared/types";
import { Dropdown } from "./RightClickMenu";
import { report } from "./ui/ErrorPopups";
import { GitHubMark } from "./ui/GitHubMark";

/** A disconnected folder can still be on disk. Only offer Clone when we know the repository. */
export function SetUp({ project, onSetUp, inTask }: { project: Project; onSetUp: (id: string, how: ProjectSetup, onStart: () => void) => Promise<void>; inTask?: boolean }) {
  const [pending, setPending] = useState<ProjectSetup | null>(null);
  const active = useRef(false);
  const busy = pending !== null;
  const start = (how: ProjectSetup) => {
    // Ignore duplicate clicks without changing either button while the native picker is open.
    if (active.current) return;
    active.current = true;
    void onSetUp(project.id, how, () => setPending(how)).catch(report).finally(() => {
      active.current = false;
      setPending(null);
    });
  };
  return (
    <div className={inTask ? "thread-composer set-up" : "new-chat set-up"}>
      <div className="new-chat-box">
        <div className="notice" role="group" aria-label="Set up">
          {project.repo ? <GitHubMark size={16} /> : <Folder size={16} />}
          <div className="notice-words">
            <p className="notice-title">Folder disconnected</p>
            <p className="notice-detail">Pick a location for this project.</p>
          </div>
          {project.repo ? (
            <div className="split-button">
              <button type="button" className="button primary" disabled={busy} onClick={() => start("clone")}>
                {pending === "clone" || pending === "clone-to" ? "Cloning…" : "Default location"}
              </button>
              <Dropdown
                align="end"
                disabled={busy}
                entries={[
                  { label: "Folder already exists", key: "e", run: () => start("folder") },
                  { label: "Clone in custom folder", key: "o", run: () => start("clone-to") },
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
        </div>
      </div>
    </div>
  );
}
