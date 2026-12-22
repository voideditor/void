import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { asTyped } from "../shared/instructions";
import type { RepoReviewer } from "../shared/types";
import { api } from "./api";
import { BOT_EXAMPLES, type BotExample } from "./botExamples";
import { ContextArt, MarkIcon, ReviewArt, Tile, type Mark } from "./botOnboardArt";
import { makeTask } from "./boxTasks";
import { flash } from "./moved";
import { updateState } from "./queries";
import type { Shell } from "./shell";
import { projectTarget } from "./target";
import { DialogClose } from "./ui/DialogClose";
import { report, showError } from "./ui/ErrorPopups";
import "./BotOnboard.css";

/** How long each of its first two pages is to be read before Next can be pressed (it fills as it's read). */
const READ_MS = 5000;
const PAGES = 3;
const SOURCES: [Mark, string][] = [
  ["sessions", "Sessions"],
  ["git", "Git history"],
  ["team", "Teammate sessions"],
  ["memories", "Memories"],
];
/** The bots to start from (botExamples.ts), UI quality first (the user's call: "ui ... etc all other types"), each its mark. */
const STARTERS: [Mark, BotExample][] = (
  [
    ["ui", "UI quality"],
    ["tests", "Tests"],
    ["code", "Code quality"],
    ["security", "Security"],
    ["a11y", "Accessibility"],
    ["perf", "Performance"],
    ["docs", "Docs"],
    ["flash", "No flashes"],
  ] as const
).flatMap(([mark, name]): [Mark, BotExample][] => {
  const example = BOT_EXAMPLES.find((e) => e.name === name);
  return example ? [[mark, example]] : [];
});
const BUILD = "build";
/** Kept on this computer once its first two pages have been read (Pick a starter bot reached): from then on it opens there. */
const SEEN = "bot-onboarding-seen";

function seenBefore(): boolean {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {
    // Not kept: shown from its start again next time.
  }
}

/** How many words there are in what's written. */
const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * A bot's Instructions' Onboard me (docs/design.md, A bot): one text button, the last of the line of what the bot is at its
 * tab's very bottom (the user's call, Dec 19, version C: no "(recommended)"; "this row shouldnt go between title and
 * instructions"), always there, still (panels.css; "the onboard me shouldnt fade
 * in and out it should just permanently be there"), opening its onboarding. A bot with next to nothing written (under 5
 * words) opens on it as its Instructions are come to (Dec 18: "if the user gets to the instructions page and there's very
 * little text like <5 words, just open the onboarding to begin with").
 */
export function BotOnboard({ bot, shell }: { bot: RepoReviewer; shell: Shell }) {
  const [open, setOpen] = useState(() => wordsIn(asTyped(bot.instructions)) < 5);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="bot-onboard" data-open={open || undefined}>
      <button ref={button} type="button" className="button ghost small" onClick={() => setOpen(true)}>
        <MarkIcon mark="hat" size={14} />
        <span className="label">Onboard me</span>
      </button>
      {open && <Onboarding bot={bot} shell={shell} back={button} onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * The onboarding, a dialog of three pages, as the user picked it (Dec 18, of four tried: "C", "obviously make it light mode
 * in light mode dark mode in dark mode"): centered, its page's words over its picture; each of its first two read before
 * its Next can be pressed ("forces you to read each page before clicking next ... the next button bg slowly fills left to
 * right"), a page once read not again; once its first two have been read, ever, on this computer, it opens on its last
 * ("remember if the user has seen the onboarding before, ever, and if thats the case just bring them to pick a starting
 * bot page"). Then a bot to start from: Build for me (a session that builds it with you, from
 * what's written: an ordinary session, only its first message written for you), or one of the examples, its words added
 * to the bot's (yours to change).
 */
/** How long the onboarding takes to draw itself into its Onboard me as it's closed. */
const INTO_MS = 420;

/** Its closing's animation, by name (e2e/task-box.js catches it at its end). */
const INTO_ONBOARD_ME = "into-onboard-me";

/**
 * The onboarding closed (its ×, Escape, a click off it): drawn smaller into its Onboard me, its dimming fading with it, and
 * that button flashing blue then, as a moved row does (Moved rows), so where it opens again is seen (the user's call, Dec
 * 19: "if u close out of it it should show the Onboard me thing move back to its location so the user knows they can
 * click it again"; Dec 22, the ring it had till then gone: "same for review bot onboarding close"). At once, flashing all
 * the same, with less motion asked for. Finished (a bot to start from picked), the same, then that's done (`after`: the
 * user's call, Dec 19: "if u pick an option the same fadeout should appear with the onboarding modal").
 */
function useCloseInto(back: RefObject<HTMLButtonElement | null>, onClose: () => void) {
  const content = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const dismiss = (after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    void drawInto(content.current, overlay.current, back.current).then(() => {
      onClose();
      // On the button itself: it has no row's film behind its words.
      if (back.current) flash(back.current, "itself");
      after?.();
    });
  };
  return { content, overlay, dismiss };
}

/** The dialog (`content`) drawn into `button`'s box, fading as it lands; settled once it has (at once with neither, or less motion asked for). */
async function drawInto(content: HTMLElement | null, overlay: HTMLElement | null, button: HTMLElement | null): Promise<void> {
  if (!content || !button || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const [from, to] = [content.getBoundingClientRect(), button.getBoundingClientRect()];
  const [dx, dy] = [to.left + to.width / 2 - (from.left + from.width / 2), to.top + to.height / 2 - (from.top + from.height / 2)];
  // Its own transform (centered, on whole pixels) kept, the move and the shrink round it.
  const own = getComputedStyle(content).transform.replace("none", "");
  content.style.pointerEvents = "none";
  const timing: KeyframeAnimationOptions = { duration: INTO_MS, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" };
  const runs = [
    content.animate(
      [
        { transform: `translate(0px, 0px) ${own} scale(1, 1)`, opacity: 1 },
        { opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) ${own} scale(${to.width / from.width}, ${to.height / from.height})`, opacity: 0 },
      ],
      { ...timing, id: INTO_ONBOARD_ME },
    ),
    ...(overlay ? [overlay.animate([{ opacity: 1 }, { opacity: 0 }], timing)] : []),
  ];
  await Promise.all(runs.map((run) => run.finished)).catch(() => {});
}

function Onboarding({ bot, shell, back, onClose }: { bot: RepoReviewer; shell: Shell; back: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { content, overlay, dismiss } = useCloseInto(back, onClose);
  // Seen before (ever, on this computer: the user's call, Dec 18): open on Pick a starter bot, every page ready.
  const [seen] = useState(seenBefore);
  const [page, setPage] = useState(seen ? PAGES - 1 : 0);
  const [read, setRead] = useState(seen ? [true, true, true] : [false, false, true]);
  useEffect(() => {
    if (page === PAGES - 1) markSeen();
  }, [page]);
  const [pick, setPick] = useState(BUILD);
  const started = useRef<string | null>(null);
  const ready = read[page] ?? true;
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setRead((was) => was.map((r, i) => r || i === page)), READ_MS);
    return () => window.clearTimeout(timer);
  }, [page, ready]);
  const forward = () => {
    if (!ready) return;
    if (page < PAGES - 1) setPage(page + 1);
    else {
      started.current = pick;
      dismiss(() => {
        if (pick === BUILD) buildForMe(bot, shell);
        else void startFrom(bot, STARTERS.find(([, s]) => s.name === pick)?.[1]).then(focusInstructions);
      });
    }
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") forward();
    else if (e.key === "ArrowLeft" && page > 0) setPage(page - 1);
  };
  const label = labelOf(page, pick);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && dismiss()}>
      <Dialog.Portal>
        <Dialog.Overlay ref={overlay} className="overlay alert-overlay" />
        <Dialog.Content
          ref={content}
          className="onboard"
          data-page={page}
          aria-describedby={undefined}
          onKeyDown={keys}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            document.querySelector<HTMLButtonElement>(".onboard-next")?.focus();
          }}
          onCloseAutoFocus={(e) => {
            // Started from an example: its words in the bot's, ready to change, the caret at their end once they're in.
            if (started.current !== null && started.current !== BUILD) e.preventDefault();
          }}
        >
          <div className="onboard-copy" key={page}>
            <div className="onboard-step">
              {page + 1} of {PAGES}
            </div>
            <PageWords page={page} pick={pick} onPick={setPick} />
          </div>
          {page < PAGES - 1 && <div className="onboard-stage">{page === 0 ? <ReviewArt /> : <ContextArt marks={SOURCES.map(([mark]) => mark)} />}</div>}
          <div className="onboard-nav">
            {page > 0 && (
              <button type="button" className="onboard-back" onClick={() => setPage(page - 1)}>
                Back
              </button>
            )}
            <NextButton key={page} ready={ready} label={label} onPress={forward} />
          </div>
          <Dialog.Close asChild>
            <DialogClose />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Next's words: Next, and last, what Start starts. */
function labelOf(page: number, pick: string): string {
  if (page < PAGES - 1) return "Next";
  return pick === BUILD ? "Start session" : `Start with ${pick}`;
}

/** A page's words: its mark, its title, and what it says, lists or offers. */
function PageWords({ page, pick, onPick }: { page: number; pick: string; onPick: (pick: string) => void }) {
  if (page === 0)
    return (
      <>
        <Tile mark="bot" size="badge" />
        <Dialog.Title className="onboard-title">Bots review changes before the code is merged</Dialog.Title>
      </>
    );
  if (page === 1)
    return (
      <>
        <Tile mark="hat" size="badge" />
        <Dialog.Title className="onboard-title">Bots continuously improve using context from</Dialog.Title>
        <ul className="onboard-sources">
          {SOURCES.map(([mark, name], i) => (
            <li key={mark} style={{ "--i": i }}>
              <Tile mark={mark} />
              {name}
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <>
      <Dialog.Title className="onboard-title">Pick a starter bot</Dialog.Title>
      <Starters pick={pick} onPick={onPick} />
    </>
  );
}

/** Page 3's choices: Build for me (recommended, picked at first), or a bot to start from. */
function Starters({ pick, onPick }: { pick: string; onPick: (pick: string) => void }) {
  return (
    <>
      <button type="button" className="onboard-build" data-picked={pick === BUILD || undefined} onClick={() => onPick(BUILD)}>
        <Tile mark="spark" size="big" />
        <span className="onboard-build-words">
          <b>
            Build for me <span className="onboard-rec">Recommended</span>
          </b>
          <small>Builds it with you in a session, from what you&apos;ve written</small>
        </span>
        <MarkIcon mark="link" size={16} />
      </button>
      <div className="onboard-or">Or start from</div>
      <div className="onboard-starters">
        {STARTERS.map(([mark, s]) => (
          <button key={s.name} type="button" className="onboard-starter" data-picked={pick === s.name || undefined} onClick={() => onPick(s.name)}>
            <Tile mark={mark} />
            {s.name}
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * Next (and, last, Start): while its page is read, its background fills from its left in --accent, its words turning
 * --on-accent as it passes them, and a press does nothing; once full, it goes on. Never dimmed: it's waiting, not off.
 */
function NextButton({ ready, label, onPress }: { ready: boolean; label: string; onPress: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <button ref={button} type="button" className="onboard-next" data-ready={ready || undefined} aria-disabled={!ready} style={{ "--read": `${READ_MS}ms` }} onClick={onPress}>
      <span className="onboard-next-fill" />
      <span className="onboard-next-label">{label}</span>
      <span className="onboard-next-label on" aria-hidden>
        {label}
      </span>
    </button>
  );
}

/**
 * Build for me: a session in the bot's project, opened, asking its Main agent to build the bot with you, with what's
 * written for it so far; an ordinary session, as the board's box makes one, no skill of its own (the user's call, Dec 18:
 * "dont add this skill ... we will add skills and uversally give it to all sessiions in the future").
 */
function buildForMe(bot: RepoReviewer, shell: Shell) {
  const target = projectTarget(bot.projectId);
  const now = asTyped(bot.instructions).trim();
  const text = [`Build the review bot “${bot.name}” with me.`, ...(now ? [`What I've written for it so far:\n\n${now}`] : [])].join("\n\n");
  makeTask(shell, { target, files: [] }, { text, task: { title: "", visibility: "shared", kind: "run" } }).catch(report);
}

/** An example to start from: its words the bot's instructions, after what's there (nothing written over). */
async function startFrom(bot: RepoReviewer, example: BotExample | undefined): Promise<void> {
  if (!example) return;
  const now = asTyped(bot.instructions).trim();
  const text = now ? `${now}\n\n${example.instructions}` : example.instructions;
  await updateState(() => api.setRepoReviewerInstructions(bot.id, text)).catch((err: unknown) => showError("Couldn’t start the bot from the example", err));
}

/** The bot's instructions, shown, the caret at their end (a frame on, its words drawn). */
function focusInstructions() {
  window.requestAnimationFrame(caretAtEnd);
}

function caretAtEnd() {
  const box = [...document.querySelectorAll<HTMLTextAreaElement>(".bot-page .bot-instructions-box")].find((el) => el.getClientRects().length > 0);
  box?.focus();
  box?.setSelectionRange(box.value.length, box.value.length);
}
