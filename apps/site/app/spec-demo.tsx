"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LuArrowLeft, LuCheck, LuChevronDown, LuFileDiff, LuGitPullRequestArrow, LuInfo, LuLayers, LuPanelRight, LuPlus, LuSearchCheck, LuX } from "react-icons/lu";
import { BotRobot, Composer, Counts, Pointer, Replay, Sidebar, Spinner, TitleBar, movePointer, pressPointer, type BotColor } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";

/** The spec, item by item, in the order they're added. */
const ITEMS = [
  "Can you make it so that users can get logged in by a magic link in their email, or with Google?",
  "When a user's session expires, make sure browser security is respected: clear its cookies, and send them back to sign in.",
  "Implement tokens in the keychain too",
  "Make it so logout signs out on all devices now",
  "Are we using supabase for this?",
  "Migrate off of supabase to AWS",
  "I tested this and noticed switching tabs is slow. Please add & run tests to ensure switches happen within 50ms, ideally faster.",
  "The magic link email looks off in Gmail's dark mode, can you fix its colors?",
  "Show which devices are signed in, in Settings, each with a button to sign it out",
];

/** What the agents change, in the Changes pane's order. */
const FILES: { name: string; counts: [number, number] }[] = [
  { name: "refresh.ts", counts: [64, 12] },
  { name: "rotate.ts", counts: [48, 0] },
  { name: "keychain.ts", counts: [31, 4] },
  { name: "session.ts", counts: [0, 7] },
  { name: "rotate.test.ts", counts: [71, 0] },
  { name: "tabs.test.ts", counts: [58, 0] },
  { name: "email.ts", counts: [14, 9] },
  { name: "devices.ts", counts: [92, 3] },
];

/** The project's PR reviewers, the three every project starts with, each in its color. */
const BOTS: { name: string; color: BotColor }[] = [
  { name: "Code quality", color: "blue" },
  { name: "UI quality", color: "purple" },
  { name: "Flash", color: "teal" },
];

/** Its commits, oldest first; the pane lists them newest first. */
const COMMITS = [
  { title: "Renew the refresh token before it expires", detail: "7be0d14 · 9m" },
  { title: "Send an expired session to sign in", detail: "a3f9c21 · 4m" },
  { title: "Sign out of every device on logout", detail: "e41c0b7 · 1m" },
];

type ItemState = "done" | "working" | "asking";

/** The window at a moment of the walkthrough. */
interface Frame {
  /** What's in the input box, to be sent; and the send button, pressed. */
  typed: string;
  pressed: boolean;
  /** Each item sent: what it's at, and whether what's under it (its question, what the agent told them) shows. */
  items: { state: ItemState; more: boolean }[];
  /** The agents the Swarm Manager has started (a tab each). */
  agents: number;
  /** Once they're done, its PR reviewers at its last commit, in the column's Background tab: reviewing it, then passed. */
  reviews: "none" | "running" | "passed";
  /** The user's pointer: coming in to item 3's question, clicking its first answer, going. That answer, clicked. */
  pointer: "in" | "click" | "out" | null;
  chosen: boolean;
  /** Reviewed: Create PR, the task's next step, floating over the input box. */
  pr: boolean;
  files: boolean[];
  commits: number;
}

const START: Frame = { typed: "", pressed: false, items: [], agents: 0, reviews: "none", pointer: null, chosen: false, pr: false, files: FILES.map(() => false), commits: 0 };

const copy = (frame: Frame): Frame => ({ ...frame, items: frame.items.map((item) => ({ ...item })), files: [...frame.files] });

/**
 * The walkthrough, in milliseconds from its start. The user sends 1 (in the input box at once, as it comes into view), and a
 * few seconds on, 2, as the Swarm Manager starts an agent; 2 is done, and they send 3, 4 and 5 (3 asks something meanwhile;
 * another agent starts); their pointer comes in and answers 3's question, 5 (a quick question) is answered, and they send 6;
 * they send 7, 4 is done, and they send 8 and 9. A while on, 9 is done, then the rest, out of order (7, 1, 8, 3, 6), one
 * each 1.8s; beside it, its PR reviewers review its last commit (the column's Background tab) and pass it, and Create PR
 * floats over the input box. Its files and commits come in as the agents go.
 */
function script() {
  const s = new Script<Frame>();
  const sent: number[] = [];
  /** The user sends item i: the input box empty `pause`ms, then the item comes into it, whole, and is sent. */
  const send = (i: number, pause: number) => {
    s.after(pause, (f) => void (f.typed = ITEMS[i] ?? ""));
    s.after(800, (f) => void (f.pressed = true));
    s.after(120, (f) => {
      f.typed = "";
      f.pressed = false;
      f.items.push({ state: "working", more: false });
    });
    sent[i] = s.time;
  };
  /** The agents finish item i, `after`ms on: what they told them about 5 shows. */
  const resolve = (i: number, after: number) => s.after(after, (f) => Object.assign(f.items[i] ?? {}, { state: "done", more: i === 4 }));
  const at = (i: number, ms: number, apply: (f: Frame) => void) => s.at((sent[i] ?? 0) + ms, apply);
  const item = (f: Frame, i: number) => f.items[i] ?? { state: "working", more: false };

  send(0, 0);
  send(1, 2500);
  resolve(1, 2200);
  send(2, 1000);
  send(3, 800);
  send(4, 800);
  resolve(4, 3300);
  send(5, 900);
  send(6, 800);
  const four = resolve(3, 1400);
  send(7, 900);
  send(8, 800);
  resolve(8, 3000);
  for (const i of [6, 0, 7, 2, 5]) resolve(i, 1800);
  // Every item done: the agents stop, and its PR reviewers review its last commit, and pass it.
  s.after(300, (f) => {
    f.agents = 2;
    f.reviews = "running";
  });
  s.after(2600, (f) => void (f.reviews = "passed"));
  s.after(700, (f) => void (f.pr = true));

  at(0, 1500, (f) => void (f.agents = 1));
  at(0, 1800, (f) => void (f.files[0] = true));
  at(0, 3000, (f) => void (f.files[1] = true));
  at(1, 1200, (f) => void (f.commits = 1));
  at(1, 1800, (f) => void (f.files[4] = true));
  at(1, 2400, (f) => void (f.commits = 2));
  at(2, 900, (f) => Object.assign(item(f, 2), { state: "asking", more: true }));
  at(2, 1200, (f) => void (f.files[2] = true));
  at(3, 600, (f) => void (f.agents = 2));
  at(3, 1100, (f) => void (f.files[3] = true));
  // The user answers 3: their pointer comes in to its first answer, clicks it, and goes; 3 goes on.
  at(4, 700, (f) => void (f.pointer = "in"));
  at(4, 1900, (f) => {
    f.pointer = "click";
    f.chosen = true;
  });
  at(4, 2250, (f) => Object.assign(item(f, 2), { state: "working", more: false }));
  at(4, 2400, (f) => void (f.pointer = "out"));
  at(4, 3250, (f) => void (f.pointer = null));
  s.at(four + 200, (f) => void (f.commits = 3));
  at(6, 2000, (f) => void (f.files[5] = true));
  at(7, 1200, (f) => void (f.files[6] = true));
  at(8, 1500, (f) => void (f.files[7] = true));
  return s.sorted();
}

const END = ending(START, script(), copy);

/**
 * Spec-driven development, as the app has it: a task's spec, sent item by item (each moving up from the input box into its
 * place), its Swarm Manager starting agents (a tab each) that are at all of them at once and finish them out of order, a
 * question answered on the way; its PR reviewers passing its last commit, and Create PR. Beside it, the Changes pane filling as
 * they go, then the Background tab, where the reviews show.
 */
export default function SpecDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  /** Where what was in the input box was, as it was sent: the new item moves up from there. */
  const from = useRef<DOMRect | null>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer points: at the answer it clicks. */
  const aim = useRef({ x: 0, y: 0 });
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    keepHeight: true,
    before: (next, shown) => {
      if (next.items.length > shown.items.length) from.current = typedRef.current?.querySelector(".aw-said")?.getBoundingClientRect() ?? null;
    },
  });

  // A sent item: from where it was in the input box, up into its place; its number, state and chevron show as it gets there.
  const sent = frame.items.length;
  useLayoutEffect(() => {
    const win = windowRef.current;
    const start = from.current;
    from.current = null;
    const item = win?.querySelectorAll<HTMLElement>(".aw-spec .aw-item")[sent - 1];
    const text = item?.querySelector<HTMLElement>(".aw-text");
    if (!win || !start || !item || !text) return;
    rise(win, start, text, item.querySelectorAll(".aw-id, .aw-state, .aw-chevron"));
  }, [sent]);

  // The pointer: in from the window's foot to item 3's first answer, a click, and off down to the right.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    if (!win || !pointer || !frame.pointer) return;
    if (frame.pointer === "in") {
      const answer = win.querySelector(".aw-ask-options span");
      if (!answer) return;
      const rect = within(win, answer.getBoundingClientRect());
      aim.current = { x: rect.x + 26, y: rect.y + rect.height / 2 };
      movePointer(pointer, { x: win.offsetWidth * 0.62, y: win.offsetHeight + 12 }, aim.current, 1100);
    } else if (frame.pointer === "click") pressPointer(pointer, aim.current);
    else movePointer(pointer, aim.current, { x: aim.current.x + 120, y: aim.current.y + 150 }, 800, [1, 0]);
  }, [frame.pointer]);

  const counts = FILES.filter((_, i) => frame.files[i]).reduce<[number, number]>(([a, r], f) => [a + f.counts[0], r + f.counts[1]], [0, 0]);
  // The agents done, the column shows its Background tab, where the PR reviewers' reviews are.
  const reviewing = frame.reviews !== "none";
  return (
    <>
      <div ref={windowRef} className={`aw${live ? " live" : ""}`} role="img" aria-label="Void: a task's spec sent item by item, its Swarm Manager's agents at all of them at once, finishing them out of order, its PR reviewers passing its last commit">
        <Sidebar projects={["desktop", "site", "api"]} board={null} />
        <TitleBar project="desktop" title="Auth Improvements" />

        <main className={`aw-main${frame.pr ? " pr" : ""}`}>
          <div className="aw-tabs">
            <LuArrowLeft className="aw-back" />
            <span className="aw-tab selected">Swarm Manager</span>
            {Array.from({ length: frame.agents }, (_, i) => (
              <span key={i} className="aw-tab aw-tab-new">
                Agent {i + 1}
              </span>
            ))}
            <LuPlus className="aw-tab-add" />
            <span className="aw-grow" />
            <LuPanelRight className="aw-dim aw-bar-icon" />
          </div>
          <div className="aw-spec">
            {frame.items.map(({ state, more }, i) => (
              <Item key={i} n={i + 1} state={state} text={ITEMS[i] ?? ""}>
                {i === 2 && (
                  <More open={more}>
                    <div className="aw-ask">
                      <p>On Linux with no keyring, where should the tokens go?</p>
                      <div className="aw-ask-options">
                        <span className={frame.chosen ? "chosen" : undefined}>An encrypted file</span>
                        <span>Ask at each launch</span>
                      </div>
                    </div>
                  </More>
                )}
                {i === 4 && (
                  <More open={more} tucked>
                    <div className="aw-told">
                      <LuInfo />
                      <span>Yes, we are: sign-in, magic links and Google both, already goes through Supabase Auth.</span>
                    </div>
                  </More>
                )}
              </Item>
            ))}
          </div>
          <Composer
            typed={frame.typed}
            pressed={frame.pressed}
            typedRef={typedRef}
            suggestion={
              frame.pr && (
                <span className="aw-create-pr">
                  <LuGitPullRequestArrow /> Create PR
                </span>
              )
            }
          />
        </main>

        <aside className="aw-side">
          <div className="aw-tabs">
            <span className={`aw-tab${reviewing ? "" : " selected"}`}>
              <LuFileDiff /> Changes <LuX className="aw-tab-close" />
            </span>
            {reviewing && (
              <span className="aw-tab selected aw-tab-new">
                <LuLayers /> Background <LuX className="aw-tab-close" />
              </span>
            )}
            <LuPlus className="aw-tab-add" />
          </div>
          {reviewing ? (
            <Reviews passed={frame.reviews === "passed"} />
          ) : (
            <>
              <ul className="aw-files">
                {FILES.map((file, i) => frame.files[i] && <File key={file.name} name={file.name} counts={file.counts} />)}
              </ul>
              <div className="aw-history">
                <div className="aw-history-tabs">
                  <span className="aw-tab selected">
                    Commits <span className="aw-pill-count">{frame.commits}</span>
                  </span>
                  <span className="aw-tab">
                    Past PRs <span className="aw-pill-count">0</span>
                  </span>
                </div>
                <div className="aw-scope selected">
                  <span>All changes</span>
                  <Counts counts={counts} />
                </div>
                <div className="aw-scope">Uncommitted changes</div>
                {COMMITS.slice(0, frame.commits)
                  .reverse()
                  .map((commit) => (
                    <div key={commit.detail} className="aw-scope aw-commit">
                      <span>{commit.title}</span>
                      <span className="aw-scope-detail">{commit.detail}</span>
                    </div>
                  ))}
              </div>
            </>
          )}
        </aside>

        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}

/**
 * The column's Background tab, as the app's (RunningTab.tsx): the PR reviewers at the task's last commit, a card each (its
 * verdict, its bot's robot, its name, the commit), Running now; once they've passed it, under Past.
 */
function Reviews({ passed }: { passed: boolean }) {
  const last = COMMITS.at(-1);
  const commit = last ? `${last.detail.split(" ")[0]} ${last.title}` : "";
  const cards = BOTS.map((bot) => (
    <div key={bot.name} className="aw-run">
      {passed ? <LuSearchCheck className="aw-passed" /> : <Spinner />}
      <BotRobot className="aw-bot" data-color={bot.color} />
      <span>{bot.name}</span>
      <span className="aw-run-detail">{commit}</span>
    </div>
  ));
  return (
    <div className="aw-runs">
      <RunsPart label="Running now" count={passed ? 0 : BOTS.length}>
        {passed ? <div className="aw-run none">Nothing running</div> : cards}
      </RunsPart>
      {passed && (
        <RunsPart label="Past" count={BOTS.length}>
          {cards}
        </RunsPart>
      )}
    </div>
  );
}

/** A part of the Background tab: its name, how many, and its caret, over its cards. */
function RunsPart({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <div className="aw-runs-part">
      <div className="aw-runs-fold">
        {label} <span className="aw-pill-count">{count}</span> <LuChevronDown />
      </div>
      <div className="aw-runs-cards">{children}</div>
    </div>
  );
}

function Item({ n, state, text, children }: { n: number; state: ItemState; text: string; children?: ReactNode }) {
  const icon = { done: <LuCheck />, working: <Spinner />, asking: <span className="aw-dot" /> }[state];
  return (
    <div className={`aw-item ${state}`}>
      <div className="aw-line">
        <span className="aw-id">{n}</span>
        <span key={state} className="aw-state">
          {icon}
        </span>
        <span className="aw-text">{text}</span>
        <LuChevronDown className="aw-chevron" />
      </div>
      {children}
    </div>
  );
}

/** Under an item's words, what more it has: shut, none of it; opening, it grows to its height, pushing what's under it down. */
function More({ open, tucked, children }: { open: boolean; tucked?: boolean; children: ReactNode }) {
  return (
    <div className={`aw-more${tucked ? " tucked" : ""}${open ? "" : " shut"}`}>
      <div>{children}</div>
    </div>
  );
}

/** A changed file, as the Changes pane lists it: its type's badge (TypeScript's, in Seti's blue), its name, its counts. */
function File({ name, counts }: { name: string; counts: [number, number] }) {
  return (
    <li>
      <span className="aw-file-type">TS</span>
      <span className="aw-file-name">{name}</span>
      <Counts counts={counts} />
    </li>
  );
}

