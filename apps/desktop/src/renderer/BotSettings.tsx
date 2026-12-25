import { Dialog } from "radix-ui";
import { useRef } from "react";
import type { Bot } from "../shared/types";
import { Triggers } from "./Triggers";
import { DialogClose } from "./ui/DialogClose";

/**
 * A bot's settings (docs/design.md, A bot), over its page or the board, wherever they were opened: what triggers it, for now (the
 * user's call, Dec 25: "just amke the triggers appear as a modal in settings for now"). Each change is saved as it's made; Done
 * has the focus as it opens (Enter closes it), never what removes a trigger.
 */
export function BotSettings({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const done = useRef<HTMLButtonElement>(null);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className="alert bot-settings"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            done.current?.focus();
          }}
        >
          <Dialog.Title className="alert-title">{bot.name} settings</Dialog.Title>
          <Triggers bot={bot} />
          <div className="alert-buttons">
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
