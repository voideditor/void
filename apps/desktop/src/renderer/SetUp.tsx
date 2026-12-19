import { Folder } from "lucide-react";
import { useState } from "react";
import type { Project } from "../shared/types";
import { GitHubMark } from "./ui/GitHubMark";

/** A disconnected folder can still be on disk. Only offer Clone when we know the repository. */
export function SetUp({ project, onSetUp }: { project: Project; onSetUp: (how: "clone" | "folder") => Promise<void> }) {
  const [cloning, setCloning] = useState(false);
  const localTitle = project.path ? "Folder not found" : "Folder disconnected";
  const clone = () => {
    setCloning(true);
    void onSetUp("clone").finally(() => setCloning(false));
  };
  return (
    <div className="new-chat set-up">
      <div className="new-chat-box">
        <div className="notice" role="group" aria-label="Set up">
          {project.repo ? <GitHubMark size={16} /> : <Folder size={16} />}
          <div className="notice-words">
            <p className="notice-title">{project.remote ? "Not on this computer" : localTitle}</p>
            <p className="notice-detail">{project.repo ? "Clone it from GitHub, or choose the folder it’s in." : "Choose the project folder to start a session."}</p>
          </div>
          <button type="button" className={project.repo ? "button" : "button primary"} disabled={cloning} onClick={() => void onSetUp("folder")}>
            Choose folder…
          </button>
          {project.repo && (
            <button type="button" className="button primary" disabled={cloning} onClick={clone}>
              {cloning ? "Cloning…" : "Clone"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
