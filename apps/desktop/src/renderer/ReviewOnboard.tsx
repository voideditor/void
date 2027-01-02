import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { asTyped, barelyWritten, NEW_BOT } from "../shared/instructions";
import type { RepoReviewer } from "../shared/types";
import { api } from "./api";
import { BOT_EXAMPLES, type BotExample } from "./reviewExamples";
import { ContextArt, MarkIcon, ReviewArt, Tile, type Mark } from "./reviewOnboardArt";
import { makeReview, makeTask } from "./boxTasks";
import { flash } from "./moved";
import { updateState } from "./queries";
import { botPage, type Shell } from "./shell";
import { projectTarget } from "./target";
import { DialogClose } from "./ui/DialogClose";
import { showError } from "./ui/ErrorPopups";
import "./ReviewOnboard.css";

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
/** What it's started with: a session that builds the bot with you, one of the examples, or (a new bot's) your own words. */
type Start = typeof BUILD | "own" | BotExample;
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

/** The bots its onboarding has made, since the app opened: their Instructions, come to, don't open on it again. */
const onboarded = new Set<string>();
/** A bot's page opened for something else on it (Change model, useBotErrors.ts): its onboarding isn't opened over that. */
export const notOnboarded = (bot: RepoReviewer) => void onboarded.add(bot.id);
/** The one just made to be written in, till its Instructions are drawn: they take the caret then. */
let toWrite: string | null = null;

/**
 * A bot's Instructions' Onboard me (docs/design.md, A PR bot): one text button, the last of the line of what the bot is at its
 * tab's very bottom (the user's call, Dec 19, version C: no "(recommended)"; "this row shouldnt go between title and
 * instructions"), always there, still (panels.css; "the onboard me shouldnt fade
 * in and out it should just permanently be there"), opening its onboarding. A bot with next to nothing written (under 5
 * words) opens on it as its Instructions are come to (Dec 18: "if the user gets to the instructions page and there's very
 * little text like <5 words, just open the onboarding to begin with").
 */
export function ReviewOnboard({ bot, shell }: { bot: RepoReviewer; shell: Shell }) {
  const [open, setOpen] = useState(() => barelyWritten(bot.instructions) && !onboarded.has(bot.id));
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (toWrite !== bot.id) return;
    toWrite = null;
    caretAtEnd();
  }, [bot.id]);
  const onStart = (start: Start) => {
    if (start === BUILD) buildForMe(bot, shell);
    else if (start !== "own") void startFrom(bot, start).then(() => window.requestAnimationFrame(caretAtEnd));
  };
  return (
    <div className="bot-onboard" data-open={open || undefined}>
      <button ref={button} type="button" className="button ghost small" onClick={() => setOpen(true)}>
        <MarkIcon mark="hat" size={14} />
        <span className="label">Onboard me</span>
      </button>
      {open && <Onboarding back={() => button.current} onStart={onStart} onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * A new review bot's onboarding, over whatever page is shown (its board's Bots' +, its New › Review bot, its project's New
 * review bot): the user's call, Dec 22, tried: "the bot thing has a + icon which starts the onboarding and which links them
 * to the instructions page ... if they do manual". The bot's made once a way to start it is picked, not before: Build for
 * me, its session opened; an example, or Write my own, its page opened on its Instructions, typed in at once. Closed,
 * nothing's made.
 */
export function NewReviewOnboard({ projectId, shell }: { projectId: string; shell: Shell }) {
  const onStart = (start: Start) => void startNew(start, projectId, shell).catch((err: unknown) => showError("Couldn’t make the PR bot", err));
  return <Onboarding fresh back={() => shown(".new-review")} onStart={onStart} onClose={() => shell.setNewReviewFor(null)} />;
}

/** How long the onboarding takes to draw itself into its Onboard me as it's closed. */
const INTO_MS = 420;

/** Its closing's animation, by name (e2e/bot-page.js catches it at its end). */
const INTO_ONBOARD_ME = "into-onboard-me";

/**
 * The onboarding closed (its ×, Escape, a click off it): drawn smaller into its Onboard me (a new bot's, into the + of its
 * board's Bots, if that's shown), its dimming fading with it, and that button flashing blue then, as a moved row does
 * (Moved rows), so where it opens again is seen (the user's call, Dec 19: "if u close out of it it should show the Onboard
 * me thing move back to its location so the user knows they can click it again"; Dec 22, the ring it had till then gone:
 * "same for review bot onboarding close"). At once, flashing all the same, with less motion asked for. Finished (a bot to
 * start from picked), the same, then that's done (`after`: the
 * user's call, Dec 19: "if u pick an option the same fadeout should appear with the onboarding modal").
 */
function useCloseInto(back: () => HTMLElement | null, onClose: () => void) {
  const content = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  // Closed from the keyboard (Tab since the last click), read as it starts: main.tsx clears that once the dialog's gone.
  const keyed = useRef(false);
  const dismiss = (after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    keyed.current = document.documentElement.hasAttribute("data-tabbing");
    const button = back();
    // Shown while it's drawn into and flashing, though a heading's + shows only while its row's pointed at (styles.css).
    button?.setAttribute("data-landing", "");
    void drawInto(content.current, overlay.current, button).then(() => {
      onClose();
      // On the button itself: it has no row's film behind its words.
      const flashing = button?.isConnected ? flash(button, "itself") : null;
      void (flashing?.finished ?? Promise.resolve()).catch(() => null).finally(() => button?.removeAttribute("data-landing"));
      after?.();
    });
  };
  return { content, overlay, dismiss, keyed };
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

/**
 * The onboarding, a dialog of three pages, as the user picked it (Dec 18, of four tried: "C", "obviously make it light mode
 * in light mode dark mode in dark mode"): centered, its page's words over its picture; each of its first two read before
 * its Next can be pressed ("forces you to read each page before clicking next ... the next button bg slowly fills left to
 * right"), a page once read not again; once its first two have been read, ever, on this computer, it opens on its last
 * ("remember if the user has seen the onboarding before, ever, and if thats the case just bring them to pick a starting
 * bot page"). Then a bot to start from: Build for me (a session that builds it with you, from
 * what's written: an ordinary session, only its first message written for you), or one of the examples, its words added
 * to the bot's (yours to change); a new bot's (`fresh`), write my own too, a link in the line between them. `back`: the button it's
 * drawn into as it's closed. `onStart`: told what was picked, once it has closed.
 */
function Onboarding({ fresh = false, back, onStart, onClose }: { fresh?: boolean; back: () => HTMLElement | null; onStart: (start: Start) => void; onClose: () => void }) {
  const { content, overlay, dismiss, keyed } = useCloseInto(back, onClose);
  // Seen before (ever, on this computer: the user's call, Dec 18): open on Pick a starter bot, every page ready.
  const [seen] = useState(seenBefore);
  const [page, setPage] = useState(seen ? PAGES - 1 : 0);
  const [read, setRead] = useState(seen ? [true, true, true] : [false, false, true]);
  useEffect(() => {
    if (page === PAGES - 1) markSeen();
  }, [page]);
  const [pick, setPick] = useState<string>(BUILD);
  const started = useRef<Start | null>(null);
  const ready = read[page] ?? true;
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setRead((was) => was.map((r, i) => r || i === page)), READ_MS);
    return () => window.clearTimeout(timer);
  }, [page, ready]);
  const start = (what: Start) => {
    started.current = what;
    dismiss(() => onStart(what));
  };
  const forward = () => {
    if (!ready) return;
    if (page < PAGES - 1) setPage(page + 1);
    else start(STARTERS.find(([, s]) => s.name === pick)?.[1] ?? BUILD);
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
          className="ro-onboard"
          data-page={page}
          aria-describedby={undefined}
          onKeyDown={keys}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            document.querySelector<HTMLButtonElement>(".ro-onboard-next")?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // Closed from the keyboard (useCloseInto's keyed), its button has the keys again, come to with Tab, with no ring
            // (a modal closed leaves none: main.tsx; clicked, they'd only show its tooltip); started, what it opens has them
            // (its instructions, the caret at their end).
            if (started.current === null && keyed.current) back()?.focus({ preventScroll: true });
          }}
        >
          <div className="ro-onboard-copy" key={page}>
            <div className="ro-onboard-step">
              {page + 1} of {PAGES}
            </div>
            <PageWords page={page} pick={pick} onPick={setPick} onOwn={fresh ? () => start("own") : null} />
          </div>
          {page < PAGES - 1 && <div className="ro-onboard-stage">{page === 0 ? <ReviewArt /> : <ContextArt marks={SOURCES.map(([mark]) => mark)} />}</div>}
          <div className="ro-onboard-nav">
            {page > 0 && (
              <button type="button" className="ro-onboard-back" onClick={() => setPage(page - 1)}>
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

interface StartersProps {
  pick: string;
  onPick: (pick: string) => void;
  /** Write my own: started at once, nothing picked. A new bot's alone (null, one there already). */
  onOwn: (() => void) | null;
}

/** A page's words: its mark, its title, and what it says, lists or offers. */
function PageWords({ page, ...starters }: StartersProps & { page: number }) {
  if (page === 0)
    return (
      <>
        <Tile mark="bot" size="badge" />
        <Dialog.Title className="ro-onboard-title">PR bots check changes before the code is merged</Dialog.Title>
      </>
    );
  if (page === 1)
    return (
      <>
        <Tile mark="hat" size="badge" />
        <Dialog.Title className="ro-onboard-title">PR bots continuously improve using context from</Dialog.Title>
        <ul className="ro-onboard-sources">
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
      <Dialog.Title className="ro-onboard-title">Pick a starter PR bot</Dialog.Title>
      <Starters {...starters} />
    </>
  );
}

/** Page 3's choices: Build for me (recommended, picked at first), or a bot to start from; or, for a new one, by the link in the line between, your own words. A new bot has nothing written to build from. */
function Starters({ pick, onPick, onOwn }: StartersProps) {
  return (
    <>
      <button type="button" className="ro-onboard-build" data-picked={pick === BUILD || undefined} onClick={() => onPick(BUILD)}>
        <Tile mark="spark" size="big" />
        <span className="ro-onboard-build-words">
          <b>
            Build for me <span className="ro-onboard-rec">Recommended</span>
          </b>
          <small>{onOwn ? "Builds it with you in a session" : "Builds it with you in a session, from what you've written"}</small>
        </span>
        <MarkIcon mark="link" size={16} />
      </button>
      <div className="ro-onboard-or">
        {onOwn ? (
          <span>
            Start from one of these, or{" "}
            <button type="button" className="link ro-onboard-own" onClick={onOwn}>
              write my own
            </button>
          </span>
        ) : (
          "Or start from"
        )}
      </div>
      <div className="ro-onboard-starters">
        {STARTERS.map(([mark, s]) => (
          <button key={s.name} type="button" className="ro-onboard-starter" data-picked={pick === s.name || undefined} onClick={() => onPick(s.name)}>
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
    <button ref={button} type="button" className="ro-onboard-next" data-ready={ready || undefined} aria-disabled={!ready} style={{ "--read": `${READ_MS}ms` }} onClick={onPress}>
      <span className="ro-onboard-next-fill" />
      <span className="ro-onboard-next-label">{label}</span>
      <span className="ro-onboard-next-label ro-on" aria-hidden>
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
  const text = [`Build the PR bot “${bot.name}” with me.`, ...(now ? [`What I've written for it so far:\n\n${now}`] : [])].join("\n\n");
  makeTask(shell, { target }, { text, files: [], task: { title: "", visibility: "shared" } });
}

/** A new bot, started: made (its example's name and words, else New bot, nothing written), then its session or its page shown. */
async function startNew(start: Start, projectId: string, shell: Shell): Promise<void> {
  const bot = await makeReview(shell, projectId, typeof start === "string" ? { name: NEW_BOT, instructions: "" } : start);
  onboarded.add(bot.id);
  if (start === BUILD) return buildForMe(bot, shell);
  toWrite = bot.id;
  shell.setView(botPage(bot, "instructions"));
}

/** An example to start from: its words the bot's instructions, after what's there (nothing written over). */
async function startFrom(bot: RepoReviewer, example: BotExample): Promise<void> {
  const now = asTyped(bot.instructions).trim();
  const text = now ? `${now}\n\n${example.instructions}` : example.instructions;
  await updateState(() => api.setRepoReviewerInstructions(bot.id, text)).catch((err: unknown) => showError("Couldn’t start the PR bot from the example", err));
}

/** A bot's Instructions shown, typed in at once at their end (Review PR's Write instructions): drawn now, or as they're drawn. */
export function writeInstructions(bot: RepoReviewer, shell: Shell): void {
  toWrite = bot.id;
  shell.setView(botPage(bot, "instructions"));
  // Drawn already (a tab's kept once shown): once its menu's shut and the tab's in front. Drawn just now, they've taken it.
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      if (toWrite !== bot.id) return;
      toWrite = null;
      caretAtEnd();
    }),
  );
}

/** What `selector` finds on the page as it's seen, not in a tab or a page kept behind another. */
const shown = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0) ?? null;

/** The bot's instructions, shown, typed in at once, the caret at their end. */
function caretAtEnd() {
  const box = shown(".bot-page .bot-instructions-box");
  if (!(box instanceof HTMLTextAreaElement)) return;
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
}
