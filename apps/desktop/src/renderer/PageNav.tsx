import { ArrowLeft, ArrowRight, type LucideIcon } from "lucide-react";
import type { AppState } from "../shared/types";
import { platform } from "./api";
import { readAhead } from "./chatMessages";
import type { PageHistory } from "./pageHistory";
import { readRemote } from "./remoteReads";
import type { View } from "./shell";
import type { ShellActions } from "./shellActions";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

const mac = platform === "darwin";

/** What a page shows, read as what goes to it is reached (pointed at, or come to by the keyboard), so it's there at once. */
function reach(state: AppState, view: View | null) {
  if (view?.kind === "thread") readAhead(view.threadId);
  const task = view?.kind === "remote" ? state.remoteTasks.find((t) => t.id === view.taskId) : undefined;
  if (task) readRemote(task);
}

/** Back and Forward, at the sidebar's top, by the window's buttons (docs/design.md, Back and forward). */
export function PageNav({ state, history: { behind, ahead }, actions }: { state: AppState; history: PageHistory; actions: Pick<ShellActions, "goBack" | "goForward"> }) {
  return (
    <div className="title-nav">
      <Step label="Back" keys={mac ? "⌘←" : "Ctrl+←"} icon={ArrowLeft} on={!!behind} onReach={() => reach(state, behind)} onClick={actions.goBack} />
      <Step label="Forward" keys={mac ? "⌘→" : "Ctrl+→"} icon={ArrowRight} on={!!ahead} onReach={() => reach(state, ahead)} onClick={actions.goForward} />
    </div>
  );
}

function Step({ label, keys, icon: Icon, on, onReach, onClick }: { label: string; keys: string; icon: LucideIcon; on: boolean; onReach: () => void; onClick: () => void }) {
  return (
    <Tip label={<>{label}<Keys keys={keys} className="tip-keys" /></>} side="bottom">
      <button type="button" className="icon-button" aria-label={label} disabled={!on} onPointerEnter={onReach} onFocus={onReach} onClick={onClick}>
        <Icon size={16} />
      </button>
    </Tip>
  );
}
