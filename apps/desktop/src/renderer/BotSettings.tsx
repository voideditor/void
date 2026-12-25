import { Dialog } from "radix-ui";
import { useRef, useState } from "react";
import { sessionOf } from "../shared/bots";
import type { AppState, Bot } from "../shared/types";
import { canRun } from "./botActions";
import { BotModel, FirstMessage } from "./BotSetup";
import { PermissionPicker } from "./PermissionPicker";
import { changeBot } from "./queries";
import { Setting } from "./settings/ProjectSettings";
import type { ShellActions } from "./shellActions";
import { Triggers } from "./Triggers";
import { DialogClose } from "./ui/DialogClose";

/**
 * A bot's settings (docs/design.md, A bot), over whatever page they were opened from: till it has run, what it'll start with, its
 * first message, its model and its Permissions, from then on its session's; and what triggers it (the user's calls, Dec 25: "just
 * amke the triggers appear as a modal in settings for now", "so no page for each person/bot"). Each change is saved as it's made.
 * It opens on its first message, the caret at its end, or, once it has run, on Done (Enter closes it).
 */
export function BotSettings({ bot, state, actions, onClose }: { bot: Bot; state: AppState; actions: Pick<ShellActions, "runBot" | "openApiKeys">; onClose: () => void }) {
  const done = useRef<HTMLButtonElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  // As it opened: run from here, it closes as it was.
  const [started] = useState(() => sessionOf(state.threads, bot.id) !== undefined);
  // What's typed runs at once, saved as the box is left for the button.
  const [written, setWritten] = useState(bot.instructions !== "");
  const run = () => {
    onClose();
    void actions.runBot(bot);
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className="alert bot-settings"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (message.current ?? done.current)?.focus();
            message.current?.setSelectionRange(message.current.value.length, message.current.value.length);
          }}
        >
          <Dialog.Title className="alert-title">{bot.name} settings</Dialog.Title>
          <div className="bot-settings-body">
            {!started && (
              <>
                <FirstMessage ref={message} bot={bot} onType={(text) => setWritten(text.trim() !== "")} />
                <div className="settings-card">
                  <Setting label="Model">
                    <BotModel bot={bot} onOpenSettings={() => { onClose(); actions.openApiKeys(); }} />
                  </Setting>
                  <Setting label="Permissions">
                    <PermissionPicker value={bot.autoApprove} onChange={(autoApprove) => changeBot(bot.id, { autoApprove })} />
                  </Setting>
                </div>
              </>
            )}
            <Triggers bot={bot} />
          </div>
          <div className="alert-buttons">
            <button type="button" className="button" disabled={!(canRun(state, bot) || written)} onClick={run}>
              Run now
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
