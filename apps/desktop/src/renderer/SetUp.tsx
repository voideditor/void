import { ChevronDown, Folder } from "lucide-react";
import { useState } from "react";
import type { Project, ProjectSetup } from "../shared/types";
import { Dropdown } from "./RightClickMenu";
import { GitHubMark } from "./ui/GitHubMark";

/** A disconnected folder can still be on disk. Only offer Clone when we know the repository. */
export function SetUp({ project, onSetUp }: { project: Project; onSetUp: (how: ProjectSetup) => Promise<void> }) {
  const [pending, setPending] = useState<ProjectSetup | null>(null);
  const busy = pending !== null;
  const start = (how: ProjectSetup) => {
    setPending(how);
    void onSetUp(how).finally(() => setPending(null));
  };
  return (
    <div className="new-chat set-up">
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
