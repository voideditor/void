import { GitBranch } from "lucide-react";
import { settingsOf, type SettingsChange } from "../shared/chatSettings";
import type { Effort, Thread } from "../shared/types";
import { useBranchPicker } from "./branchPicker";
import { HarnessPicker } from "./HarnessPicker";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { SearchPicker } from "./Picker";
import { useAiSettings } from "./queries";
import type { ChatRepo } from "./target";

/**
 * A chat's own model (its effort and fast mode in its menu) and Permissions, under its input box: picked, they change for it
 * alone, and they're its kind's latest, which a new chat of its kind starts with (shared/chatSettings.ts).
 */
export function ChatPickers({ thread, onChange, onOpenSettings }: { thread: Thread; onChange: (change: SettingsChange) => void; onOpenSettings: () => void }) {
  const ai = useAiSettings();
  const own = ai && settingsOf(thread, ai);
  const chat = { effort: own?.effort, fast: own?.fast ?? false, onEffort: (effort: Effort) => onChange({ effort }), onFast: (fast: boolean) => onChange({ fast }) };
  return (
    <>
      <ModelPicker value={own?.option?.id} chat={chat} onChange={(model) => onChange({ model })} onOpenSettings={onOpenSettings} />
      <HarnessPicker value={own?.harness} onChange={(harness) => onChange({ harness })} />
      <PermissionPicker value={own?.autoApprove} onChange={(autoApprove) => onChange({ autoApprove })} />
    </>
  );
}

/** On no branch (a detached HEAD), its row's value: a name no branch can have (git takes none with a space). */
const DETACHED = "detached HEAD";

/**
 * Under a chat's input box, at its left, where the board's box has its Worktree picker: the branch its worktree's on
 * (Detached HEAD on none), its tooltip "Asks your agent to switch"; nothing for a chat in no repository (`repo`, chatRepo's).
 * Its menu, its repository's branches, local and origin's, searched as the board's are, the one it's on first. One picked
 * isn't switched to here: the chat's sent "Switch to the … branch" (`onSwitch`), and once its agent has, the pill names it
 * (docs/design.md, A chat's branch).
 */
export function ChatBranch({ repo, onSwitch }: { repo: ChatRepo | null | undefined; onSwitch: (branch: string) => void }) {
  const { branches, onOpenChange, onWarm } = useBranchPicker(repo?.project);
  if (!repo) return null;
  const { branch } = repo.worktree;
  const icon = <GitBranch size={14} />;
  const options = [
    { value: branch ?? DETACHED, label: branch ?? "Detached HEAD", icon },
    // Each read out as what picking it does.
    ...branches.filter((b) => b !== branch).map((b) => ({ value: b, label: b, name: `Switch to ${b}`, icon })),
  ];
  return (
    <SearchPicker
      label="Branch"
      tip="Asks your agent to switch"
      search="Search branches"
      empty="No branches found"
      icon={icon}
      value={branch ?? DETACHED}
      options={options}
      onOpenChange={onOpenChange}
      onWarm={onWarm}
      onChange={onSwitch}
    />
  );
}
