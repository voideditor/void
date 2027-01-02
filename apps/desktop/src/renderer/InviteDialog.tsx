import { Dialog } from "radix-ui";
import { useRef } from "react";
import type { CloudState } from "../shared/types";
import { ShareSettings } from "./settings/ShareSettings";
import { useBilling } from "./settings/TeamBilling";
import { reachLink } from "./settingsLinks";
import { DialogClose } from "./ui/DialogClose";

/**
 * Invite people… (the team switcher's): the team’s name, invite link and members, plus billing for paid owners. At the
 * buttons' left, Create a new team, which shows it in Settings › Team. Escape, Done or a click outside closes it (Escape in
 * its name being typed puts the name back first); Done has the focus as it opens (Enter closes it), the link's field none
 * till it's clicked.
 */
export function InviteDialog({ cloud, onClose, onNewTeam }: { cloud: CloudState; onClose: () => void; onNewTeam: () => void }) {
  const team = cloud.teams.find((t) => t.id === cloud.currentTeam);
  const done = useRef<HTMLButtonElement>(null);
  const billing = useBilling(cloud);
  if (!team) return null;
  const status = billing.data?.find((t) => t.id === team.id)?.status;
  const paid = team.role === "owner" && (status === "active" || status === "attention" || status === "manual");
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className="alert invite"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            done.current?.focus();
          }}
          // Left for Settings (its New team, the field there focused): the focus stays there, not back on the app behind it.
          onCloseAutoFocus={(e) => {
            if (document.querySelector(".page.settings")) e.preventDefault();
          }}
        >
          <Dialog.Title className="alert-title">Invite people to {team.name}</Dialog.Title>
          <Dialog.Description className="alert-description">Share this link to invite people.</Dialog.Description>
          <div className="alert-body invite-team">
            <ShareSettings cloud={cloud} billing={billing} showBilling={paid} />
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
