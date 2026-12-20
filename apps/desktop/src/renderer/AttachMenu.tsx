import type { FileUIPart } from "ai";
import { Camera, Folder, Paperclip, Plus } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { RefObject } from "react";
import { api, errorMessage, platform } from "./api";
import { isAttachShortcut, pickFor } from "./FileCards";
import { usePopupBounds } from "./popups";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

const mac = platform === "darwin";
const label = "Add file or folder";
const shortcut = mac ? "Meta+U" : "Control+U";

/**
 * Windows and Linux use separate system dialogs for files and directories. On a Mac, Take a screenshot too (the user's call,
 * Dec 20: "+ should open a menu with optionns"): a part of the screen picked as the Mac's screenshot picks it
 * (main/screenshot.ts), attached as a dropped image is.
 */
export function AttachMenu({ box, disabled, onAttach, onError }: {
  box: RefObject<HTMLElement | null>;
  disabled: boolean;
  /** None: a box that takes no files (a teammate's task's), so no +. */
  onAttach: ((files: FileUIPart[]) => void) | null | undefined;
  onError: (message: string | null) => void;
}) {
  const bounds = usePopupBounds();
  if (!onAttach) return null;
  const shoot = () =>
    void api.takeScreenshot().then(
      (shot) => shot && onAttach([{ type: "file", ...shot }]),
      (err: unknown) => onError(errorMessage(err)),
    );
  return (
    <DropdownMenu.Root>
      <Tip label={label}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="icon-button composer-add" aria-label={label} aria-keyshortcuts={shortcut} disabled={disabled}>
            <Plus size={16} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" side="top" sideOffset={10} align="start" {...bounds}
          onKeyDown={(event) => {
            if (!isAttachShortcut(event.nativeEvent)) return;
            event.preventDefault();
            if (!event.repeat) event.currentTarget.querySelector<HTMLElement>('[role="menuitem"]')?.click();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            box.current?.querySelector("textarea")?.focus();
          }}>
          <DropdownMenu.Item className="menu-item" aria-keyshortcuts={shortcut} onSelect={() => void pickFor(box.current)}>
            <Paperclip size={14} />
            <span className="label">{mac ? label : "Add file"}</span>
            <Keys keys={mac ? "⌘U" : "Ctrl+U"} className="menu-key" hidden />
          </DropdownMenu.Item>
          {!mac && (
            <DropdownMenu.Item className="menu-item" onSelect={() => void pickFor(box.current, "folder")}>
              <Folder size={14} />
              <span className="label">Add folder</span>
            </DropdownMenu.Item>
          )}
          {mac && (
            <DropdownMenu.Item className="menu-item" onSelect={shoot}>
              <Camera size={14} />
              <span className="label">Take a screenshot</span>
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
