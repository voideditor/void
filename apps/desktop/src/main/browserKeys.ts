/** Keys as Chrome's DevTools protocol takes them (Input.dispatchKeyEvent), from what an agent writes: "cmd+a", "Escape", "shift+Tab". */

export interface Key {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  /** What it types, for a key that types. */
  text?: string;
}

/** A key, with the modifiers held for it (the protocol's bits). */
export interface Combo {
  held: Key[];
  key: Key;
  modifiers: number;
  /** On a Mac, the editing commands it's for: there, the system makes them of a key, not the page. */
  commands: string[];
}

type Modifier = "Alt" | "Control" | "Meta" | "Shift";
const BITS: Record<Modifier, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const isModifier = (key: string): key is Modifier => Object.hasOwn(BITS, key);

const named = (code: string, keyCode: number, text?: string) => ({ code, keyCode, ...(text === undefined ? {} : { text }) });
const NAMED: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: named("Enter", 13, "\r"), Tab: named("Tab", 9), Backspace: named("Backspace", 8), Delete: named("Delete", 46), Escape: named("Escape", 27),
  " ": named("Space", 32, " "), ArrowUp: named("ArrowUp", 38), ArrowDown: named("ArrowDown", 40), ArrowLeft: named("ArrowLeft", 37),
  ArrowRight: named("ArrowRight", 39), Home: named("Home", 36), End: named("End", 35), PageUp: named("PageUp", 33), PageDown: named("PageDown", 34),
  Insert: named("Insert", 45), Shift: named("ShiftLeft", 16), Control: named("ControlLeft", 17), Alt: named("AltLeft", 18), Meta: named("MetaLeft", 91),
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, named(`F${i + 1}`, 112 + i)])),
};
const ALIASES: Record<string, string> = {
  return: "Enter", enter: "Enter", esc: "Escape", escape: "Escape", space: " ", tab: "Tab", backspace: "Backspace", delete: "Delete", del: "Delete",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft",
  arrowright: "ArrowRight", home: "Home", end: "End", pageup: "PageUp", pgup: "PageUp", pagedown: "PageDown", pgdn: "PageDown", insert: "Insert",
  cmd: "Meta", command: "Meta", meta: "Meta", super: "Meta", win: "Meta", ctrl: "Control", control: "Control", alt: "Alt", option: "Alt",
  opt: "Alt", shift: "Shift",
};
/** Punctuation's codes, as on a US keyboard. */
const PUNCTUATION: Record<string, [string, number]> = {
  "-": ["Minus", 189], "=": ["Equal", 187], "[": ["BracketLeft", 219], "]": ["BracketRight", 221], "\\": ["Backslash", 220], ";": ["Semicolon", 186],
  "'": ["Quote", 222], ",": ["Comma", 188], ".": ["Period", 190], "/": ["Slash", 191], "`": ["Backquote", 192],
};
/**
 * macOS's editing commands for keys, by modifiers (in this order: Shift, Control, Alt, Meta) and code: Cocoa's selectors, without
 * their colons. Enter needs none: it types a return.
 */
const MAC_COMMANDS: Record<string, string> = {
  Backspace: "deleteBackward", Delete: "deleteForward", ArrowUp: "moveUp", ArrowDown: "moveDown", ArrowLeft: "moveLeft", ArrowRight: "moveRight",
  Home: "scrollToBeginningOfDocument", End: "scrollToEndOfDocument", PageUp: "scrollPageUp", PageDown: "scrollPageDown",
  "Shift+ArrowUp": "moveUpAndModifySelection", "Shift+ArrowDown": "moveDownAndModifySelection", "Shift+ArrowLeft": "moveLeftAndModifySelection",
  "Shift+ArrowRight": "moveRightAndModifySelection", "Shift+Backspace": "deleteBackward",
  "Alt+Backspace": "deleteWordBackward", "Alt+Delete": "deleteWordForward", "Alt+ArrowLeft": "moveWordLeft", "Alt+ArrowRight": "moveWordRight",
  "Shift+Alt+ArrowLeft": "moveWordLeftAndModifySelection", "Shift+Alt+ArrowRight": "moveWordRightAndModifySelection",
  "Meta+Backspace": "deleteToBeginningOfLine", "Meta+ArrowUp": "moveToBeginningOfDocument", "Meta+ArrowDown": "moveToEndOfDocument",
  "Meta+ArrowLeft": "moveToLeftEndOfLine", "Meta+ArrowRight": "moveToRightEndOfLine", "Shift+Meta+ArrowLeft": "moveToLeftEndOfLineAndModifySelection",
  "Shift+Meta+ArrowRight": "moveToRightEndOfLineAndModifySelection", "Meta+KeyA": "selectAll", "Meta+KeyC": "copy", "Meta+KeyX": "cut",
  "Meta+KeyV": "paste", "Meta+KeyZ": "undo", "Shift+Meta+KeyZ": "redo",
};

/** One key's name (or alias, any case), or a single character. */
function keyNamed(name: string, shifted: boolean): Key {
  const known = ALIASES[name.toLowerCase()] ?? name;
  const entry = NAMED[known];
  if (entry) return { key: known, code: entry.code, windowsVirtualKeyCode: entry.keyCode, ...(entry.text === undefined ? {} : { text: entry.text }) };
  if (!/^.$/u.test(name)) throw new Error(`"${name}" isn't a key: name one (Enter, Tab, Escape, ArrowDown, F5…) or a character.`);
  const upper = name.toUpperCase();
  const key = shifted ? upper : name;
  if (/^[A-Z]$/.test(upper)) return { key, code: `Key${upper}`, windowsVirtualKeyCode: upper.charCodeAt(0), text: key };
  if (/^\d$/.test(name)) return { key, code: `Digit${name}`, windowsVirtualKeyCode: name.charCodeAt(0), text: key };
  const [code, keyCode] = PUNCTUATION[name] ?? ["", 0];
  return { key, code, windowsVirtualKeyCode: keyCode, text: key };
}

/** "cmd+shift+z": the keys held, then the key; "+" alone, or last ("ctrl++"), is the key itself. */
function combo(spec: string, mac: boolean): Combo {
  const parts = spec.split(/(?<!^)\+(?!$)/);
  const last = parts.pop() ?? spec;
  const held = parts.map((part) => keyNamed(part, false));
  const holding = held.map((k) => k.key).filter(isModifier);
  if (holding.length < held.length) throw new Error(`In "${spec}", hold only cmd, ctrl, alt or shift.`);
  const modifiers = holding.reduce((bits, m) => bits | BITS[m], 0);
  const key = keyNamed(last, holding.includes("Shift"));
  const command = mac ? MAC_COMMANDS[[...(["Shift", "Control", "Alt", "Meta"] as const).filter((m) => holding.includes(m)), key.code].join("+")] : undefined;
  // Only shift: the key still types (its capital); with others, it's a shortcut.
  const { text, ...silent } = key;
  const typing = holding.every((m) => m === "Shift") && text !== undefined;
  return { held, key: typing ? key : silent, modifiers, commands: command ? [command] : [] };
}

/** Keys to press one after another, as "Escape", "cmd+a" or "shift+Tab ArrowDown Enter". */
export function parseKeys(keys: string, mac = process.platform === "darwin"): Combo[] {
  const specs = keys.trim().split(/\s+/).filter(Boolean);
  if (specs.length === 0) throw new Error("Name a key to press.");
  return specs.map((spec) => combo(spec, mac));
}

/** The protocol's modifier bits for "shift", "cmd+shift" and the like. */
export function modifierBits(names: string | undefined): number {
  if (!names?.trim()) return 0;
  return names.split("+").reduce((bits, name) => {
    const key = ALIASES[name.trim().toLowerCase()] ?? "";
    if (!isModifier(key)) throw new Error(`${name} isn't a key to hold: use cmd, ctrl, alt or shift.`);
    return bits | BITS[key];
  }, 0);
}
