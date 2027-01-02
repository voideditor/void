import { focusElsewhere } from "./backKeys";
import { WORDS } from "./MessageField";
import { userAt } from "./userAt";

/** What has the focus where it is: what's being typed in, a menu, a dialog. */
const TYPED_IN = 'input, textarea, [contenteditable="true"], [role="menu"], [role="dialog"], [role="alertdialog"]';

/**
 * The column full screen (docs/design.md, The side column), its chat's box gone: the terminal or side chat in front in the
 * user's half (either half's, with them in neither) has the focus, so what's typed goes there, not to the tab, the row or the
 * nothing that had it. Only as the user comes to it, or clicks or opens a tab there: never by what an agent opens, or the rest
 * of what they're typing would go to a shell. Beside its chat, nothing.
 */
export const focusSide = () =>
  void requestAnimationFrame(() => {
    if (document.querySelector(".main-pane") || focusElsewhere() || document.activeElement?.closest(TYPED_IN)) return;
    const place = userAt();
    document.querySelector<HTMLElement>(`[data-pane="side"] .side-body${place ? `[data-place="${place}"]` : ""} :is(${WORDS}, .terminal-view .xterm-helper-textarea)`)?.focus();
  });
