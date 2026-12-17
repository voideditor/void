import { Dialog } from "radix-ui";
import { useRef } from "react";
import type { CloudState } from "../shared/types";
import { ShareSettings } from "./settings/ShareSettings";
import { reachLink } from "./settingsLinks";
import { DialogClose } from "./ui/DialogClose";

/**
 * Invite people… (the team switcher's): the team's settings in a dialog, as Settings › Team has them (its name, and Edit for
 * its owners; its invite link to copy, and Reset link; its members, and Leave), but Add a member (this is that); at the
 * buttons' left, Create a new team, which shows it in Settings › Team. Escape, Done or a click outside closes it (Escape in
 * its name being typed puts the name back first); Done has the focus as it opens (Enter closes it), the link's field none
 * till it's clicked.
 */
export function InviteDialog({ cloud, onClose, onNewTeam }: { cloud: CloudState; onClose: () => void; onNewTeam: () => void }) {
  const team = cloud.teams.find((t) => t.id === cloud.currentTeam);
  const done = useRef<HTMLButtonElement>(null);
  if (!team) return null;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content
          className="alert invite"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            done.current?.focus();
          }}
        >
          <Dialog.Title className="alert-title">Invite people to {team.name}</Dialog.Title>
          <Dialog.Description className="alert-description">Anyone with the invite link can join.</Dialog.Description>
          <div className="alert-body invite-team">
            <ShareSettings cloud={cloud} />
          </div>
          <div className="alert-buttons">
            <button type="button" className="link alert-aside" onClick={onNewTeam} onPointerEnter={reachLink} onFocus={reachLink}>
              New team
            </button>
            <Dialog.Close ref={done} className="button primary">
              Done
            </Dialog.Close>
          </div>
          <Dialog.Close asChild><DialogClose /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
