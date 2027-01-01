import { BrowserWindow, clipboard, Menu, webContents, type ContextMenuParams, type MenuItemConstructorOptions, type Session, type WebContents } from "electron";
import path from "node:path";
import { appWindow, emit } from "./ipc";

// Automated runs open no native menu: it would hold the app until someone picked from it.
const hidden = process.argv.includes("--hidden") || process.argv.includes("--smoke-test");
const mac = process.platform === "darwin";

/** Where a right-click selects nothing already (preload/rightClick.ts). */
const quiet = new WeakSet<Session>();

/** A misspelled word's: what it may have been, and to have it known from now on. */
function spelling(page: WebContents, { misspelledWord, dictionarySuggestions }: ContextMenuParams): MenuItemConstructorOptions[] {
  if (!misspelledWord) return [];
  const pick = (word: string) => {
    // It goes in place of what's selected, so once the page says the word is.
    page.ipc.removeAllListeners("right-click:selected").once("right-click:selected", () => page.replaceMisspelling(word));
    page.send("right-click:word");
  };
  const guesses = dictionarySuggestions.map((word): MenuItemConstructorOptions => ({ label: word.replaceAll("&", "&&"), click: () => pick(word) }));
  return [
    ...(guesses.length ? guesses : [{ label: "No Guesses Found", enabled: false }]),
    { label: mac ? "Learn Spelling" : "Add to Dictionary", click: () => void page.session.addWordToSpellCheckerDictionary(misspelledWord) },
  ];
}

/** Web links only: a local file's page has its key in its address (browserFiles.ts). */
const link = ({ linkURL }: ContextMenuParams): MenuItemConstructorOptions[] =>
  /^(https?|mailto):/i.test(linkURL) ? [{ label: "Copy Link Address", click: () => void clipboard.writeText(linkURL) }] : [];

/** What's known of a right-click from its page, said just before Chromium's own event (preload/rightClick.ts). */
interface Said {
  /** Whether the user had words selected: Chromium's event is of the word it selects itself. */
  any: boolean;
  /** What the app's field has to take back and put back; null if its undo's Chromium's. */
  undoing: { undo: boolean; redo: boolean } | null;
  /** The app's terminal: nothing in it to cut, and off a Mac, Ctrl with a letter is its shell's (^C stops what's running). */
  terminal: boolean;
}

/** Undo or Redo in a page: in the app's, its field's own (renderer/textUndo.ts), which Chromium's knows nothing of. */
function step(page: WebContents, back: boolean): void {
  if (page === appWindow()?.webContents) emit("text:undo", back);
  else if (back) page.undo();
  else page.redo();
}

const UNDO = "CmdOrCtrl+Z";
const REDO = process.platform === "win32" ? "Ctrl+Y" : "CmdOrCtrl+Shift+Z";

/** The Edit menu: Electron's, but its Undo and Redo the field's own. Elsewhere (a file dialog's name), the system's. */
export function editMenu(): MenuItemConstructorOptions {
  const stepping = (back: boolean) => () => {
    const page = BrowserWindow.getFocusedWindow() && webContents.getFocusedWebContents();
    if (page) step(page, back);
    else if (mac) Menu.sendActionToFirstResponder(back ? "undo:" : "redo:");
  };
  const separator: MenuItemConstructorOptions = { type: "separator" };
  const speech: MenuItemConstructorOptions = { label: "Speech", submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] };
  const onMac: MenuItemConstructorOptions[] = [{ role: "pasteAndMatchStyle" }, { role: "delete" }, { role: "selectAll" }, separator, speech];
  return {
    label: "Edit",
    submenu: [
      { id: "undo", label: "Undo", accelerator: UNDO, click: stepping(true) },
      { id: "redo", label: "Redo", accelerator: REDO, click: stepping(false) },
      separator, { role: "cut" }, { role: "copy" }, { role: "paste" },
      ...(mac ? onMac : [{ role: "delete" } as const, separator, { role: "selectAll" } as const]),
    ],
  };
}

/** A field's, or selected words' Copy; `inApp`, in the app's page. */
function editing(page: WebContents, { isEditable, editFlags, selectionText }: ContextMenuParams, { undoing, terminal }: Omit<Said, "any">, inApp: boolean): MenuItemConstructorOptions[][] {
  const keys = (accelerator: string) => (terminal && !mac ? {} : { accelerator });
  const selectAll = () => {
    page.selectAll();
    // A terminal picks its own text out.
    if (inApp) emit("text:select-all");
  };
  // The app's own fields all hold plain text, though Chromium takes an input box's editor for one that can be styled.
  const styled = !inApp && editFlags.canEditRichly;
  const copy: MenuItemConstructorOptions = { label: "Copy", ...keys("CmdOrCtrl+C"), enabled: editFlags.canCopy, click: () => page.copy() };
  if (!isEditable) return [selectionText.trim() ? [copy] : []];
  return [
    [
      { label: "Undo", ...keys(UNDO), enabled: undoing?.undo ?? editFlags.canUndo, click: () => step(page, true) },
      { label: "Redo", ...keys(REDO), enabled: undoing?.redo ?? editFlags.canRedo, click: () => step(page, false) },
    ],
    [
      { label: "Cut", ...keys("CmdOrCtrl+X"), enabled: editFlags.canCut && !terminal, click: () => page.cut() },
      copy,
      { label: "Paste", ...keys("CmdOrCtrl+V"), enabled: editFlags.canPaste, click: () => page.paste() },
      ...(styled ? [{ label: mac ? "Paste and Match Style" : "Paste as Plain Text", accelerator: mac ? "Cmd+Option+Shift+V" : "Ctrl+Shift+V", enabled: editFlags.canPaste, click: () => page.pasteAndMatchStyle() }] : []),
      { label: "Select All", ...keys("CmdOrCtrl+A"), enabled: inApp || editFlags.canSelectAll, click: selectAll },
    ],
  ];
}

/**
 * Text's right-click menu (docs/design.md, Text's menu): Electron has none of its own. The system's, not the app's
 * (RightClickMenu), as it's drawn over a browser tab's page. In the app's page, where there's one is the page's to say
 * (renderer/textMenu.ts). `inApp`: it's the app's page.
 */
export function textMenu(page: WebContents, inApp: boolean): void {
  const { session } = page;
  if (!quiet.has(session)) {
    quiet.add(session);
    session.registerPreloadScript({ type: "frame", filePath: path.join(__dirname, "..", "preload", "rightClick.js") });
  }
  let said: Said | null = null;
  page.ipc.on("right-click", (_event, any: unknown, ...[own, undo, redo, terminal]: unknown[]) => {
    said = { any: any === true, undoing: inApp && own === true ? { undo: undo === true, redo: redo === true } : null, terminal: inApp && terminal === true };
  });
  page.on("context-menu", (_event, told) => {
    const params = said?.any === false ? { ...told, selectionText: "", editFlags: { ...told.editFlags, canCut: false, canCopy: false } } : told;
    const on = { undoing: said?.undoing ?? null, terminal: said?.terminal ?? false };
    said = null;
    const groups = [spelling(page, params), link(params), ...editing(page, params, on, inApp)].filter((group) => group.length > 0);
    if (groups.length === 0) return;
    const menu = Menu.buildFromTemplate(groups.flatMap((group, i) => (i ? [{ type: "separator" as const }, ...group] : group)));
    const window = appWindow();
    // Not told its frame (Electron's `frame`), or macOS adds its own to it: Ask Siri, Writing Tools, Services.
    if (!hidden && window) menu.popup({ window, sourceType: params.menuSourceType });
  });
}
