import { Folder, Paperclip } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { RefObject } from "react";
import { platform } from "./api";
import { fieldOf, isAttachShortcut, pickFor } from "./FileCards";
import { usePopupBounds } from "./popups";
import { useMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import { PlusIcon } from "./ui/ComposerIcons";
import { Keys } from "./ui/Keys";

const mac = platform === "darwin";
const shortcut = mac ? "Meta+U" : "Control+U";

const NONE: MenuEntry[] = [];

/** Windows and Linux use separate system dialogs for files and directories. */
export function AttachMenu({ box, disabled, takesFiles, adds = NONE }: {
  box: RefObject<HTMLElement | null>;
  disabled: boolean;
  /** No + in a box that doesn't (a teammate's task's). */
  takesFiles: boolean;
  /** What else it adds, under its files (a session's Schedule and Triggers). */
  adds?: MenuEntry[] | undefined;
}) {
  const bounds = usePopupBounds();
  const more = useMenu(adds, DropdownMenu);
  if (!takesFiles) return null;
  return (
    <DropdownMenu.Root onOpenChange={(open) => !open && more.reset()}>
      <Tip label="Add">
        <DropdownMenu.Trigger asChild>
          <button type="button" className="icon-button composer-add" aria-label="Add" aria-keyshortcuts={shortcut} disabled={disabled}>
            <PlusIcon />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        {/* 11 over the +: 2 over the box (its 26 circle a pixel lower than a 28, as it was). */}
        <DropdownMenu.Content className="menu" side="top" sideOffset={11} align="start" {...bounds}
          onKeyDown={(event) => {
            // Escape over a tooltip, and what else it adds by its letter (Schedule S, Triggers T), as in any menu.
            more.content.onKeyDown(event);
            if (!isAttachShortcut(event.nativeEvent)) return;
            event.preventDefault();
            if (!event.repeat) event.currentTarget.querySelector<HTMLElement>('[role="menuitem"]')?.click();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            fieldOf(box.current)?.focus();
          }}>
          {/* What one of what else it adds opens (a schedule's fields) is the menu's, in its place. */}
          {!more.opened && (
            <DropdownMenu.Item className="menu-item" aria-keyshortcuts={shortcut} onSelect={() => void pickFor(box.current)}>
              <Paperclip size={14} />
              <span className="label">{mac ? "Add file or folder" : "Add file"}</span>
              <Keys keys={mac ? "⌘U" : "Ctrl+U"} className="menu-key" hidden />
            </DropdownMenu.Item>
          )}
          {!mac && !more.opened && (
            <DropdownMenu.Item className="menu-item" onSelect={() => void pickFor(box.current, "folder")}>
              <Folder size={14} />
              <span className="label">Add folder</span>
            </DropdownMenu.Item>
          )}
          {more.items}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
