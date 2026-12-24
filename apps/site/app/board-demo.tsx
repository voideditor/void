"use client";

import { useLayoutEffect, useRef } from "react";
import { BoardBox, Card, ME, Pointer, Replay, ReviewerRow, Section, Sidebar, TEAMMATE, TitleBar, movePointer, pressPointer, type SessionLine } from "./app-window";
import { Script, ending, rise, useWalkthrough, within } from "./walkthrough";

/** Who's on the board, in the order they're on it: its people, you first, then its bots. `extra`: not on a phone. */
const PEOPLE = [
  { id: "me", name: ME, hue: 232 },
  { id: "teammate", name: TEAMMATE, hue: 148 },
  { id: "priya", name: "Priya", hue: 25, extra: true },
] as const;
const BOTS = [
  { id: "summary", name: "Morning summary", about: "Weekdays at 9:00 AM", hue: 262, extra: true },
  { id: "triage", name: "Bug triage", about: "Every hour", hue: 340, extra: false },
  { id: "deps", name: "Dependency updates", about: "Every Monday at 8:00 AM", hue: 172, extra: true },
] as const;
type Who = (typeof PEOPLE)[number]["id"] | (typeof BOTS)[number]["id"];

type Session = Omit<SessionLine, "key">;
type Review = { title: string; number: number; passed: boolean };

/** The board at a moment of the walkthrough. */
interface Frame {
  typed: string;
  /** Each one's sessions, newest first, and how many more they have. */
  sessions: Record<Who, { key: string; session: Session }[]>;
  more: Record<Who, number>;
  reviews: { quality: Review; security: Review };
  /** When they were made: a while ago, or now. */
  reviewed: string;
  /** A teammate's or a bot's session that just came in, lit a moment. */
  lit: string | null;
  pointer: "in" | "press" | "still" | "out" | null;
}

const at = (key: string, session: Session) => ({ key, session });
const SITEMAP: Review = { title: "Fix the sitemap", number: 411, passed: true };

const START: Frame = {
  typed: "",
  sessions: {
    me: [at("images", { title: "Cache product images", pr: "merged", time: "3h" }), at("search", { title: "Speed up search", time: "7h" }), at("footer", { title: "Translate the footer", time: "1d" })],
    teammate: [at("node", { title: "Upgrade to Node 24", doing: "running", time: "now" }), at("sitemap", { title: "Fix the sitemap", pr: "open", time: "25m" }), at("pickup", { title: "Store pickup", pr: "merged", time: "21h" })],
    priya: [at("coupons", { title: "Coupon codes", doing: "running", time: "now" }), at("orders", { title: "Order history page", pr: "open", time: "48m" }), at("address", { title: "Address autocomplete", time: "4h" })],
    summary: [at("thu", { title: "Thu, 9:00 AM", doing: "new", time: "1h" }), at("wed", { title: "Wed, 9:00 AM", time: "1d" }), at("tue", { title: "Tue, 9:00 AM", time: "2d" })],
    triage: [at("tax", { title: "Wrong tax for Oregon", pr: "merged", time: "2h" }), at("emails", { title: "Order emails sent twice", pr: "merged", time: "1d" }), at("zip", { title: "ZIP code cut short", time: "3d" })],
    deps: [at("monday", { title: "Mon, 8:00 AM", pr: "merged", time: "3d" }), at("before", { title: "Mon, 8:00 AM", pr: "merged", time: "1w" })],
  },
  more: { me: 3, teammate: 4, priya: 2, summary: 0, triage: 0, deps: 0 },
  reviews: { quality: SITEMAP, security: SITEMAP },
  reviewed: "24m",
  lit: null,
  pointer: null,
};

/** Its sessions are changed as it plays, each list and session a copy of its own. */
const copy = (frame: Frame): Frame => ({
  ...frame,
  sessions: Object.fromEntries(Object.entries(frame.sessions).map(([who, list]) => [who, list.map(({ key, session }) => ({ key, session: { ...session } }))])) as Frame["sessions"],
  reviews: { quality: { ...frame.reviews.quality }, security: { ...frame.reviews.security } },
});

/**
 * A few minutes of a team's: you start two sessions from the box; one opens a pull request, which both PR reviewers pass, and
 * it's merged. Meanwhile a teammate starts one, another's is asked something and answers, and a bot finds a bug and takes it to
 * a pull request, reviewed the same way.
 */
function script() {
  const s = new Script<Frame>();
  const start = (f: Frame, who: Who, key: string, title: string) => void f.sessions[who].unshift(at(key, { title, doing: "running", time: "now" }));
  const change = (who: Who, key: string, change: Partial<Session>) => (f: Frame) => {
    const line = f.sessions[who].find((l) => l.key === key);
    if (line) line.session = { ...line.session, ...change };
  };
  /** One of yours, typed in the box and sent: by Enter, or by the pointer's click. */
  const send = (key: string, title: string, ms: number, click: boolean) => {
    s.at(ms, (f) => void (f.typed = title));
    if (click) s.at(ms + 900, (f) => void (f.pointer = "press"));
    s.at(ms + (click ? 1160 : 900), (f) => {
      f.typed = "";
      if (click) f.pointer = "still";
      start(f, "me", key, title);
    });
  };
  /** A teammate's, or a bot's. */
  const arrive = (who: Who, key: string, title: string, ms: number) =>
    s.at(ms, (f) => {
      start(f, who, key, title);
      f.lit = key;
    });
  /** Both PR reviewers on a pull request, then each passing it. */
  const review = (title: string, number: number, ms: number) => {
    s.at(ms, (f) => {
      f.reviews = { quality: { title, number, passed: false }, security: { title, number, passed: false } };
      f.reviewed = "now";
    });
    s.at(ms + 2300, (f) => void (f.reviews.quality.passed = true));
    s.at(ms + 3100, (f) => void (f.reviews.security.passed = true));
  };

  send("pay", "Add Apple Pay to checkout", 0, false);
  s.at(1700, (f) => void (f.pointer = "in"));
  send("dark", "Dark mode for settings", 1700, true);
  s.at(4100, (f) => void (f.pointer = "out"));
  s.at(5000, (f) => void (f.pointer = null));
  s.at(4600, change("priya", "coupons", { doing: "asking" }));
  arrive("triage", "safari", "Checkout spins on Safari", 5800);
  s.at(7400, change("teammate", "node", { doing: undefined, pr: "open" }));
  arrive("teammate", "alt", "Alt text for products", 8300);
  s.at(9700, change("me", "pay", { doing: "new", pr: "open" }));
  review("Add Apple Pay to checkout", 412, 10500);
  s.at(11600, change("priya", "coupons", { doing: "running" }));
  s.at(14700, change("me", "pay", { pr: "merged" }));
  s.at(16000, change("triage", "safari", { doing: "new", pr: "open" }));
  review("Checkout spins on Safari", 413, 16800);
  s.at(21200, change("triage", "safari", { pr: "merged" }));
  s.at(23600, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

const plural = (n: number) => `${n} ${n === 1 ? "session" : "sessions"}`;

/** The board of a team at work, by who: its PR reviewers, its people and its bots, each a card with their latest sessions. */
export default function BoardDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer is, in the window's pixels. */
  const aim = useRef({ x: 0, y: 0 });
  /** Where each session was, and what was typed, just before one comes in. */
  const was = useRef<{ tops: Map<HTMLElement, number>; sent: { key: string; rect: DOMRect } | null } | null>(null);
  const lines = (win: HTMLElement) => [...win.querySelectorAll<HTMLElement>(".aw-session")];
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    firstPlayFrom: () => true,
    before: (next, shown) => {
      const win = windowRef.current;
      if (!win || total(next) === total(shown)) return;
      const first = next.sessions.me[0]?.key;
      const said = typedRef.current?.querySelector(".aw-said");
      was.current = {
        tops: new Map(lines(win).map((line) => [line, within(win, line.getBoundingClientRect()).y])),
        sent: first && first !== shown.sessions.me[0]?.key && said ? { key: first, rect: said.getBoundingClientRect() } : null,
      };
    },
  });

  // A session comes in at the top of its card: yours rises there from the box; the ones under it slide down to make room.
  const count = total(frame);
  useLayoutEffect(() => {
    const win = windowRef.current;
    const change = was.current;
    was.current = null;
    if (!win || !change) return;
    for (const line of lines(win)) {
      const title = line.querySelector<HTMLElement>(".aw-session-title");
      if (change.sent && line.dataset.key === change.sent.key && title) {
        // On its card's color as it goes, so what it passes doesn't show through it.
        line.classList.add("rising");
        const done = () => line.classList.remove("rising");
        rise(win, change.sent.rect, title, line.querySelectorAll(".aw-session-end"), line).finished.then(done, done);
        continue;
      }
      const top = change.tops.get(line);
      const to = within(win, line.getBoundingClientRect()).y;
      if (top === undefined || Math.abs(top - to) < 1) continue;
      line.animate([{ transform: `translateY(${top - to}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
    }
  }, [count]);

  // The pointer goes to the box's Send, clicks it, then leaves the window.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    if (!win || !pointer) return;
    if (frame.pointer === "in") {
      const send = win.querySelector(".aw-boardbox .aw-send");
      if (!send) return;
      const r = within(win, send.getBoundingClientRect());
      aim.current = { x: r.x + r.width / 2 + 3, y: r.y + r.height / 2 + 3 };
      movePointer(pointer, { x: win.offsetWidth * 0.7, y: win.offsetHeight + 12 }, aim.current, 800);
    } else if (frame.pointer === "press") {
      pressPointer(pointer, aim.current);
    } else if (frame.pointer === "out") {
      movePointer(pointer, aim.current, { x: aim.current.x + 110, y: aim.current.y + 140 }, 800, [1, 0]);
    }
  }, [frame.pointer]);

  const linesOf = (who: Who): SessionLine[] => frame.sessions[who].map(({ key, session }) => ({ key, ...session }));
  return (
    <>
      <div
        ref={windowRef}
        className={`aw board${live ? " live" : ""}`}
        role="img"
        aria-label="Void’s board for a team: its PR reviewers and the pull request each is on, a card for each person with their latest sessions, and a card for each bot. You start two sessions. One opens a pull request, both reviewers pass it, and it’s merged. A bot finds a bug and takes it to a pull request the same way."
      >
        <Sidebar projects={["web", "mobile"]} board="web" />
        <TitleBar project="web" />
        <div className="aw-main">
          <div className="aw-groups">
            <Section name="PR Reviewers" count={2}>
              <ReviewerRow name="Code quality" review={frame.reviews.quality} time={frame.reviewed} />
              <ReviewerRow name="Security" review={frame.reviews.security} time={frame.reviewed} />
            </Section>
            <Section name="People" count={PEOPLE.length}>
              <div className="aw-cards">
                {PEOPLE.map(({ id, ...person }) => (
                  <Card key={id} {...person} about={plural(frame.sessions[id].length + frame.more[id])} sessions={linesOf(id)} lit={frame.lit} />
                ))}
              </div>
            </Section>
            <Section name="Bots" count={BOTS.length}>
              <div className="aw-cards">
                {BOTS.map(({ id, ...bot }) => (
                  <Card key={id} {...bot} bot sessions={linesOf(id)} lit={frame.lit} />
                ))}
              </div>
            </Section>
          </div>
          <BoardBox typed={frame.typed} pressed={frame.pointer === "press"} typedRef={typedRef} />
        </div>
        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}

/** How many sessions are on it: it changes as one comes in. */
const total = (frame: Frame) => Object.values(frame.sessions).reduce((n, list) => n + list.length, 0);
