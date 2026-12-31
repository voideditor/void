import { ArrowBigUp, ArrowLeft, ArrowRight, ChevronUp, Command, CornerDownLeft, Option, type LucideIcon } from "lucide-react";

/** The keys drawn, not typed: a font's ↩, ⌃ and arrows sit high (and its ⌘ low), and aren't every font's. */
const DRAWN: Partial<Record<string, LucideIcon>> = { "⌘": Command, "⇧": ArrowBigUp, "⌥": Option, "⌃": ChevronUp, "↩": CornerDownLeft, "←": ArrowLeft, "→": ArrowRight };

/**
 * A shortcut, as a menu's item or a tooltip shows it (docs/design.md, Keys): ⌘, ⇧, ⌥, ⌃, ↩, ← and → lucide's (12), centered on the
 * words beside them; the rest as typed. A drawn key's character is still its words (a screen reader's, the page's text),
 * unseen. `hidden`, where what it's on says its keys otherwise (a menu item's `aria-keyshortcuts`).
 */
export function Keys({ keys, className, hidden = false }: { keys: string; className: string; hidden?: boolean }) {
  return (
    <kbd className={`keys ${className}`} aria-hidden={hidden || undefined}>
      {Array.from(keys, (key, i) => {
        const Drawn = DRAWN[key];
        return Drawn ? (
          <span key={i} className="key-drawn">
            <Drawn size={12} aria-hidden />
            <span className="key-text">{key}</span>
          </span>
        ) : (
          <span key={i} className="key-typed">
            {key}
          </span>
        );
      })}
    </kbd>
  );
}
