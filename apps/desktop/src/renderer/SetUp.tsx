import { useState } from "react";
import { GitHubMark } from "./ui/GitHubMark";

/**
 * A team's project not on this computer, where its board's box would be (docs/design.md, Set up): a notice that it isn't,
 * and its two ways here: Choose folder… (a checkout of it here already), or Clone (into the folder new projects go in).
 */
export function SetUp({ onSetUp }: { onSetUp: (how: "clone" | "folder") => Promise<void> }) {
  const [cloning, setCloning] = useState(false);
  const clone = () => {
    setCloning(true);
    void onSetUp("clone").finally(() => setCloning(false));
  };
  return (
    <div className="new-chat set-up">
      <div className="new-chat-box">
        <div className="notice" role="group" aria-label="Set up">
          <GitHubMark size={16} />
          <div className="notice-words">
            <p className="notice-title">Not on this computer</p>
            <p className="notice-detail">Clone it from GitHub, or choose the folder it’s in.</p>
          </div>
          <button type="button" className="button" onClick={() => void onSetUp("folder")}>
            Choose folder…
          </button>
          <button type="button" className="button primary" disabled={cloning} onClick={clone}>
            {cloning ? "Cloning…" : "Clone"}
          </button>
        </div>
      </div>
    </div>
  );
}
