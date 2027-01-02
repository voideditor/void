import { Checkbox, RadioGroup } from "radix-ui";
import { useEffect, useRef, type MouseEvent as Press, type ReactNode, type RefObject } from "react";
import type { Question } from "../shared/types";

/** Something else, picked: no option's label (those are words), so it's never taken for one. */
export const OTHER = "\u0000other";

/** A row's number, which its key picks it by: counted in CSS, never read as the answer's words (the user's call, Dec 22: "instead 1 2 3 4"). */
const Place = () => <span className="question-place" aria-hidden />;

interface OwnProps {
  question: Question;
  picked: boolean;
  onPick: (on: boolean) => void;
  value: string;
  onType: (text: string) => void;
  /** What answers it, at its row's right: an answer in words alone, nothing else asked with it (its box no last row then). */
  end?: ReactNode;
}

/**
 * An answer in the user's own words, typed on its row, no field of its own. Going into it picks it; pressed again (its words
 * aside, where that moves the caret), it's unpicked, its words kept (the user's call, Dec 22: "something else doesnt let me
 * unselect"), as it is left with nothing in it. Enter submits the form; Shift+Enter adds a line.
 */
function OwnAnswer({ question, picked, onPick, value, onType, end }: OwnProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  // A question with no options to pick (ask_user_text's) is answered here alone: the answer, not something else, its number
  // none, never unpicked by a press (there's nothing else to pick).
  const alone = question.options.length === 0;
  const press = (e: Press) => {
    // Its button's, its own.
    if (e.target instanceof Element && e.target.closest(".asks-buttons")) return;
    const inWords = e.target === field.current;
    if (e.button !== 0 || (picked ? inWords && value : inWords)) return;
    e.preventDefault();
    if (!picked || alone) return field.current?.focus();
    field.current?.blur();
    onPick(false);
  };
  return (
    <div className="question-option question-option-other" data-state={picked ? "checked" : "unchecked"} onMouseDown={press}>
      {!alone && <Place />}
      <textarea
        ref={field}
        rows={1}
        className="question-other"
        aria-label={`Your own answer to: ${question.question}`}
        placeholder={alone ? "Enter your response" : "Something else…"}
        value={value}
        onFocus={() => onPick(true)}
        onBlur={() => !value.trim() && onPick(false)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        onChange={(e) => {
          onType(e.target.value);
          onPick(true);
        }}
      />
      {end && <span className="asks-buttons">{end}</span>}
    </div>
  );
}

/** An option's row: its number, its label, and what it means on a line of its own under it. */
const Words = ({ label, description }: { label: string; description?: string | undefined }) => (
  <>
    <Place />
    <span className="question-option-text">
      <span className="question-option-label">{label}</span>
      {description && <span className="question-option-description">{description}</span>}
    </span>
  </>
);

interface OptionsProps {
  question: Question;
  chosen: string[];
  /** What's picked, from what it is by then: a press that leaves Something else (its blur) and picks another both count. */
  pick: (change: (was: string[]) => string[]) => void;
  typed: string;
  type: (text: string) => void;
  /** What answers it, at its own answer's row's right (OwnProps' `end`). */
  end?: ReactNode;
}

/**
 * A question's options (docs/design.md, Asks; the user's call, Dec 22: "typically 1 item per row"): each a row of the box, its
 * number, its label, and what it means under it, filled as it's pointed at; the last, Something else, typed in place. Clicked,
 * one's picked, its row darker and nothing else ("when i click it the bg darkens no checks no fill in numbers"), nothing sent
 * till Select; clicked again, it's not. Of one answer, each picked takes the place of the one that was, Something else too.
 */
export function Options({ question: q, chosen, pick, typed, type, end }: OptionsProps) {
  const toggle = (label: string, on: boolean) => pick((was) => [...was.filter((l) => l !== label), ...(on ? [label] : [])]);
  /** Something else, picked or not; of one answer, picked, it's in place of the option that was. */
  const own = (on: boolean) =>
    pick((was) => {
      if (was.includes(OTHER) === on) return was;
      const others = q.multiSelect || !on ? was.filter((l) => l !== OTHER) : [];
      return on ? [...others, OTHER] : others;
    });
  const rows = q.options.map((o) =>
    q.multiSelect ? (
      <Checkbox.Root key={o.label} className="question-option" checked={chosen.includes(o.label)} onCheckedChange={(on) => toggle(o.label, on === true)}>
        <Words {...o} />
      </Checkbox.Root>
    ) : (
      // Clicked again, unpicked. The arrow keys pick as they move, and Space picks (a click of detail 0): neither unpicks.
      <RadioGroup.Item key={o.label} className="question-option" value={o.label} onClick={(e) => e.detail > 0 && chosen.includes(o.label) && pick(() => [])}>
        <Words {...o} />
      </RadioGroup.Item>
    ),
  );
  const last = <OwnAnswer question={q} picked={chosen.includes(OTHER)} onPick={own} value={typed} onType={type} end={end} />;
  return q.multiSelect ? (
    <div className="question-options" role="group" aria-label={q.question}>{rows}{last}</div>
  ) : (
    <RadioGroup.Root className="question-options" aria-label={q.question} value={chosen.find((l) => l !== OTHER) ?? ""} onValueChange={(label) => pick(() => [label])}>
      {rows}
      {last}
    </RadioGroup.Root>
  );
}

/** Whether a key's free for an ask: not typed into a field, nor a menu's or a dialog's. */
function free(e: KeyboardEvent): boolean {
  const el = e.target;
  return !(el instanceof Element) || !el.closest("input, textarea, select, [contenteditable], [role=menu], [role=dialog], [role=alertdialog], .menu");
}

/** A number alone: an option's place. */
const placeOf = (e: KeyboardEvent) => (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey ? Number(e.key) : 0);

/**
 * What a key does on the ask shown: a number picks the option in that place (or unpicks it, as a click does), the one after them
 * Something else; Enter, on nothing else that takes it (a button does), gives what's picked: Select. Never a call to allow's, nor
 * a Skip, which can't be undone.
 */
function pressed(ask: Element, e: KeyboardEvent): HTMLElement | null {
  if (e.key === "Enter") {
    const onButton = e.target instanceof Element && !!e.target.closest("button:not(.question-option), a");
    return onButton || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ? null : ask.querySelector<HTMLElement>(".asks-done.primary");
  }
  return ask.querySelectorAll<HTMLElement>(".question-options > button.question-option, .question-option-other > .question-other")[placeOf(e) - 1] ?? null;
}

/** The ask shown first on the page: the main chat's, over a side chat's; not one out of sight (a chat kept, those paged past). */
const firstAsk = () => [".main-pane .asks-shown", ".asks-shown"].flatMap((at) => [...document.querySelectorAll<HTMLElement>(at)]).find((ask) => !ask.closest("[hidden]"));

/** Whether any of it's in sight: the chat scrolled up from it, no key answers it. */
function inSight(ask: Element): boolean {
  const [box, chat] = [ask.getBoundingClientRect(), ask.closest(".messages")?.getBoundingClientRect()];
  return !!chat && box.bottom > chat.top && box.top < chat.bottom;
}

/**
 * The keys of the page's first ask (in `asks`, one shown of them; `on`, while there's one), while it's in sight and focus isn't in
 * a field, a menu or a dialog (the user's call, Dec 22: number keys pick, Enter sends): its options' numbers, then Enter.
 */
export function useAskKeys(asks: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && !placeOf(e)) || e.defaultPrevented || e.isComposing || !free(e)) return;
      const first = firstAsk();
      if (!first || !asks.current?.contains(first) || !inSight(first)) return;
      const to = pressed(first, e);
      if (!to) return;
      e.preventDefault();
      // The input box took it first (typeIntoChat, shellActions.ts): the ask has the next number's, and Enter.
      if (placeOf(e)) first.focus({ preventScroll: true });
      if (to instanceof HTMLTextAreaElement) to.focus();
      // As a click is (detail 1): an option's number picks it, or unpicks it, as clicking it does.
      else to.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [asks, on]);
}
