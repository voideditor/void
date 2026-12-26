// Our own robot (stateIcons.tsx), not lucide's, as every bot is drawn.
import { BotIcon as Robot } from "../stateIcons";
import type { RepoReviewer } from "../../shared/types";

/** The bots' colors (tokens.css `--bot-*`), the least alarming first: a project's first bot is blue, its eighth red. */
const COLORS = ["blue", "purple", "teal", "orange", "pink", "green", "yellow", "red"] as const;

/** A bot's color (docs/design.md, Bot icon): one to a bot in its project, by its place among them (`bots`, as saved); a bot gone, none. */
export function botColor(id: string, bots: readonly RepoReviewer[]): string | undefined {
  const bot = bots.find((b) => b.id === id);
  if (!bot) return undefined;
  return COLORS[bots.filter((b) => b.projectId === bot.projectId).indexOf(bot) % COLORS.length];
}

/** A bot's robot, by its name wherever it's named (docs/design.md, Bot icon): 14 (on a tab, 13, as its icons are), in its color; with none (a bot gone), `--muted`. */
export function BotIcon({ color, size = 14 }: { color: string | undefined; size?: number }) {
  return <Robot size={size} className="bot-icon" data-color={color} aria-hidden />;
}
