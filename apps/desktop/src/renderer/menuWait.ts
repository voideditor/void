import { flushSync } from "react-dom";

/**
 * A menu's entry chosen before what it shows is read (its `wait`, RightClickMenu.tsx): its menu, kept open meanwhile, shut as
 * Escape shuts it (Radix's, on the document: from a submenu too, the whole menu) in the frame `run` shows what it opens, once
 * that's read, never a frame between (docs/design.md, Menu); `chosen` marked first, so the focus stays where that puts it, not
 * back on what opened the menu. Its menu shut meanwhile (`target`, the entry, gone), nothing's run.
 */
export function runOnceRead(target: EventTarget | null, reading: Promise<unknown>, chosen: { current: boolean }, run: () => void): void {
  void reading.catch(() => {}).then(() => {
    if (!(target instanceof Element) || !target.isConnected) return;
    flushSync(() => {
      chosen.current = true;
      target.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      run();
    });
  });
}
