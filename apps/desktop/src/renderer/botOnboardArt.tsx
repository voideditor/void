import type { CSSProperties, ReactNode } from "react";

declare module "react" {
  interface CSSProperties {
    /** A new bot's onboarding's pictures and pages: how far a commit goes to its bot, and an item's place in its turn. */
    "--dx"?: string;
    "--i"?: number;
    /** How far round a clock's hand goes to come to its time. */
    "--turns"?: string;
    /** How long its Next takes to fill. */
    "--read"?: string;
  }
}

/**
 * A new bot's onboarding's own marks (BotOnboard, docs/design.md, A bot): drawn for it on a 24 grid, 1.6 wide and rounded as lucide's
 * are, but its own (the user's call, Dec 18: "not generic icons but looks good somehow what cursor or devin would do"); each
 * on a tile, lit from above (BotOnboard.css).
 */
const GLYPHS = {
  bot: (
    <>
      <rect x="5" y="8" width="14" height="11" rx="3.5" />
      <path d="M12 8V5.2" />
      <circle cx="12" cy="4.2" r="1.1" />
      <path d="M9.6 12.8v1.1M14.4 12.8v1.1M2.8 12.6v2.6M21.2 12.6v2.6" />
    </>
  ),
  triggers: (
    <>
      <path d="M9 18.9A8 8 0 1 0 5.1 15L4 20z" />
      <path d="M12.4 7.4v4.4l2.9 1.7" />
    </>
  ),
  hat: (
    <>
      <path d="M2.5 9.4 12 5l9.5 4.4L12 13.8z" />
      <path d="M6.4 11.4v4.4c0 1.5 2.5 2.7 5.6 2.7s5.6-1.2 5.6-2.7v-4.4" />
      <path d="M21.5 9.4v4.9" />
    </>
  ),
  sessions: (
    <>
      <path d="M4 6.6A2.6 2.6 0 0 1 6.6 4h6.8A2.6 2.6 0 0 1 16 6.6v3.8a2.6 2.6 0 0 1-2.6 2.6H9.2L6 15.6V13h-.2A1.8 1.8 0 0 1 4 11.2z" />
      <path d="M18.6 8.6A1.6 1.6 0 0 1 20 10.2v4.2a2 2 0 0 1-2 2h-.4V19l-3-2.6h-3.4" />
    </>
  ),
  git: (
    <>
      <circle cx="7" cy="5.5" r="2" />
      <circle cx="7" cy="18.5" r="2" />
      <circle cx="17" cy="8.5" r="2" />
      <path d="M7 7.5v9" />
      <path d="M17 10.5c0 3.8-4.2 3.6-8.3 6.3" />
    </>
  ),
  team: (
    <>
      <circle cx="9" cy="8.2" r="3" />
      <path d="M3.6 19c.6-3 2.8-4.6 5.4-4.6s4.8 1.6 5.4 4.6" />
      <circle cx="16.6" cy="7.4" r="2.3" />
      <path d="M15.6 12.5c2.5-.2 4.4 1.2 4.9 3.9" />
    </>
  ),
  memories: (
    <>
      <path d="M12 3.6 20.5 8 12 12.4 3.5 8z" />
      <path d="M3.5 12.2 12 16.6l8.5-4.4" />
      <path d="M3.5 16.2 12 20.6l8.5-4.4" />
    </>
  ),
  spark: (
    <>
      <path d="M11 3.6 12.9 8.4 17.6 10.3 12.9 12.2 11 17 9.1 12.2 4.4 10.3 9.1 8.4z" />
      <path d="M18.3 15.2l.8 1.8 1.8.8-1.8.8-.8 1.8-.8-1.8-1.8-.8 1.8-.8z" />
    </>
  ),
  link: (
    <>
      <path d="M8 16 16 8" />
      <path d="M9.5 8H16v6.5" />
    </>
  ),
  tests: (
    <>
      <path d="M9.5 3.5h5" />
      <path d="M10.5 3.5v5.2L5.7 17.2A2 2 0 0 0 7.4 20.2h9.2a2 2 0 0 0 1.7-3l-4.8-8.5V3.5" />
      <path d="M7.6 14.2h8.8" />
    </>
  ),
  code: (
    <>
      <path d="M9 4.5c-2 0-2.5 1-2.5 2.5v2.3c0 1.2-.8 2.2-2 2.7 1.2.5 2 1.5 2 2.7V17c0 1.5.5 2.5 2.5 2.5" />
      <path d="M15 4.5c2 0 2.5 1 2.5 2.5v2.3c0 1.2.8 2.2 2 2.7-1.2.5-2 1.5-2 2.7V17c0 1.5-.5 2.5-2.5 2.5" />
    </>
  ),
  security: (
    <>
      <path d="M12 3.5 19 6v5.4c0 4.3-3 7.6-7 9.1-4-1.5-7-4.8-7-9.1V6z" />
      <path d="m9.2 12 2 2 3.8-3.9" />
    </>
  ),
  ui: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.6" />
      <path d="M3.5 9h17M9 9v10.5" />
    </>
  ),
  flash: (
    <>
      <path d="M13 3.5 6.6 12.8H12l-1 7.7 6.5-9.4H12z" />
      <path d="M4.5 4.5l15 15" />
    </>
  ),
  a11y: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="7.7" r="1.2" />
      <path d="M8.2 10.2 12 11l3.8-.8M12 11v3.1l-2.1 3.9M12 14.1l2.1 3.9" />
    </>
  ),
  perf: (
    <>
      <path d="M4.6 16.6a8 8 0 1 1 14.8 0" />
      <path d="m12 14 3.6-4.1" />
      <circle cx="12" cy="14.2" r="1.2" />
    </>
  ),
  docs: (
    <>
      <path d="M7 3.5h7l4.5 4.5v11A1.5 1.5 0 0 1 17 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z" />
      <path d="M13.5 3.5v5h5M8.6 13h6.8M8.6 16.4h4.6" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type Mark = keyof typeof GLYPHS;

export function MarkIcon({ mark, size = 16 }: { mark: Mark; size?: number }) {
  return (
    <svg className="onboard-mark" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPHS[mark]}
    </svg>
  );
}

const TILE_MARK = { badge: 20, big: 22 } as const;

/** A mark on its tile: a list's (30), the one over a page's title (`badge`, 38), Build for me's (`big`, 44). */
export function Tile({ mark, size }: { mark: Mark; size?: keyof typeof TILE_MARK }) {
  return (
    <span className={size ? `onboard-tile ${size}` : "onboard-tile"}>
      <MarkIcon mark={mark} size={size ? TILE_MARK[size] : 16} />
    </span>
  );
}

/** Its tiles' light, from above (BotOnboard.css), for the marks drawn in a picture. */
function TileLight({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="onboard-light-top" />
        <stop offset="1" className="onboard-light-bottom" />
      </linearGradient>
    </defs>
  );
}

/** A mark drawn in a picture, centered where it's put, `size` across. */
function Glyph({ mark, size }: { mark: Mark; size: number }) {
  return (
    <g className="gl" transform={`translate(${-size / 2} ${-size / 2}) scale(${size / 24})`}>
      {GLYPHS[mark]}
    </g>
  );
}

/** Slack's logo, on a 24 grid, in its own colors on light and dark alike, as Slack has it. */
const SLACK = [
  ["#e01e5a", "M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52zm1.271 0a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522z"],
  ["#36c5f0", "M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52zm0 1.271a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521z"],
  ["#2eb67d", "M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522zm-1.268 0a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522z"],
  ["#ecb22e", "M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522zm0-1.268a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523z"],
] as const;

/** What sets the bot off, on a card: its picture 18 in, its two lines beside it, checked at its corner once it's done. */
function Asks({ turn, x, line, children }: { turn: "slack" | "clock"; x: number; line: string; children: ReactNode }) {
  return (
    <g className={turn}>
      <path className="ln" d={line} />
      <path className="sent" d={line} pathLength={1} />
      <g transform={`translate(${x} 0)`}>
        <rect className="tl" x=".5" y="4.5" width="227" height="67" rx="15" fill="url(#onboard-light-0)" />
        {children}
        <g transform="translate(219 9)">
          <g className="okin">
            <circle r="10" />
            <path d="M-4.2 .4l2.8 2.8 5.7-5.9" />
          </g>
        </g>
      </g>
    </g>
  );
}

/**
 * Page 1's picture, drawn at its own size: a Slack message, then its schedule, the clock come round to its time, each sent
 * down its line and in under the bot, which rings, then checked (6.5s, again and again, the schedule's turn 2.1s after the
 * message's: both checked by 5s, the page read).
 */
export function TriggersArt() {
  return (
    <svg className="onboard-art" viewBox="0 0 598 208" aria-hidden>
      <TileLight id="onboard-light-0" />
      <Asks turn="slack" x={0} line="M114 72C114 136 176 168 265 168H299">
        <g transform="translate(18 25) scale(1.0833)">
          {SLACK.map(([fill, d]) => (
            <path key={fill} fill={fill} d={d} />
          ))}
        </g>
        <g className="said">
          <text className="who" x="56" y="34">
            Ana
          </text>
          <text className="lbl" x="56" y="54">
            <tspan className="at">@Bot</tspan> checkout is down
          </text>
        </g>
      </Asks>
      <Asks turn="clock" x={370} line="M484 72C484 136 422 168 333 168H299">
        <g className="gl" transform="translate(31 38)">
          <circle r="12.5" />
          <path className="hand" style={{ "--turns": "1turn" }} d="M0 0h-5.5" />
          <path className="hand" style={{ "--turns": "3turn" }} d="M0 0v-8.5" />
        </g>
        <text className="who" x="56" y="34">
          Weekdays at 9:00 AM
        </text>
        <text className="lbl" x="56" y="54">
          Summarize what shipped
        </text>
      </Asks>
      <g transform="translate(299 168)">
        {["slack", "clock"].map((turn) => (
          <g key={turn} className={turn}>
            <rect className="ring" x="-33.5" y="-33.5" width="67" height="67" rx="19" />
          </g>
        ))}
        <rect className="tl" x="-33.5" y="-33.5" width="67" height="67" rx="19" fill="url(#onboard-light-0)" />
        <Glyph mark="bot" size={36} />
      </g>
    </svg>
  );
}

const COMMITS = [156, 194, 232];
const dx = (x: number): CSSProperties => ({ "--dx": `${262 - x}px` });

/**
 * Page 2's picture: a session's branch off main, its commits in turn, each taken to its bot and checked, then merged into
 * main (6.5s, again and again).
 */
export function ReviewArt() {
  return (
    <svg className="onboard-art" viewBox="12 40 376 166" aria-hidden>
      <TileLight id="onboard-light-1" />
      <path className="ln" d="M24 172H376" />
      <path className="ln" d="M64 172C98 172 98 84 136 84H262" />
      <path className="ln" d="M300 84C334 84 330 172 360 172" strokeDasharray="3 4" />
      <path className="merge" d="M300 84C334 84 330 172 360 172" pathLength={1} />
      <path className="mainhot" d="M360 172H376" pathLength={1} />
      <text className="lbl" x="24" y="194">
        main
      </text>
      <text className="lbl" x="150" y="108">
        session
      </text>
      {COMMITS.map((x, i) => (
        <circle key={`c${x}`} className={`c c${i}`} cx={x} cy="84" r="5.5" />
      ))}
      {COMMITS.map((x, i) => (
        <circle key={`p${x}`} className={`pk pk${i}`} cx={x} cy="84" r="2.6" style={dx(x)} />
      ))}
      <g transform="translate(281 84)">
        <circle className="ring" r="22" />
        <rect className="tl" x="-19" y="-19" width="38" height="38" rx="11" fill="url(#onboard-light-1)" />
        <Glyph mark="bot" size={21} />
      </g>
      {COMMITS.map((x, i) => (
        <g key={`o${x}`} className={`ok ok${i}`} transform={`translate(${x} 60)`}>
          <g className="okin">
            <circle r="7.5" />
            <path d="M-3.2 .3l2.1 2.1 4.3-4.4" />
          </g>
        </g>
      ))}
      <circle className="mn" cx="360" cy="172" r="5.5" />
    </svg>
  );
}

const SOURCE_YS = [34, 87, 140, 193];

/** Page 3's picture: what it learns from, each flowing into the bot in turn, a ring round it filling as it does. */
export function ContextArt({ marks }: { marks: Mark[] }) {
  return (
    <svg className="onboard-art" viewBox="18 4 346 222" aria-hidden>
      <TileLight id="onboard-light-2" />
      {SOURCE_YS.map((y) => (
        <path key={`l${y}`} className="ln" d={`M70 ${y}C176 ${y} 196 115 270 115`} />
      ))}
      {SOURCE_YS.map((y, i) => (
        <path key={`f${y}`} className="flow" style={{ "--i": i }} d={`M70 ${y}C176 ${y} 196 115 270 115`} pathLength={1} />
      ))}
      {marks.map((mark, i) => (
        <g key={mark} className="src" style={{ "--i": i }}>
          <g transform={`translate(48 ${SOURCE_YS[i]})`}>
            <rect className="tl" x="-19" y="-17" width="38" height="34" rx="10" fill="url(#onboard-light-2)" />
            <Glyph mark={mark} size={18} />
          </g>
        </g>
      ))}
      <g transform="translate(306 115)">
        <circle className="beat" r="24" />
        <circle className="lvl0" r="31" />
        <circle className="lvl" r="31" pathLength={1} transform="rotate(-90)" />
        <rect className="tl" x="-22" y="-22" width="44" height="44" rx="13" fill="url(#onboard-light-2)" />
        <Glyph mark="bot" size={24} />
      </g>
    </svg>
  );
}
