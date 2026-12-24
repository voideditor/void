import { BotIcon } from "../stateIcons";

declare module "react" {
  interface CSSProperties {
    "--hue"?: number;
  }
}

/** The colors a face can be, each a hue it starts from: none near yellow, which is brown behind white words. */
const HUES = [5, 35, 148, 172, 200, 232, 262, 285, 310, 340];

/** The hue a name (or a bot's ID) picks, the same each time; its hash starts where the demo's names, and ours, come out apart. */
function hueOf(name: string): number {
  let hash = 43878;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) >>> 0;
  return HUES[hash % HUES.length] ?? 0;
}

/** A person's initials, one or two, on a circle in a color their name picks; `large`, on their card. */
export function Avatar({ name, large }: { name: string; large?: boolean }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word.charAt(0).toUpperCase())
      .join("") || "?";
  return (
    <span className={large ? "avatar large" : "avatar"} style={{ "--hue": hueOf(name) }} aria-hidden>
      {initials}
    </span>
  );
}

/** A bot's face, where a person's would be: its robot in white, on a rounded square in the color its ID picks (its name changes). */
export function BotAvatar({ id, large }: { id: string; large?: boolean }) {
  return (
    <span className={large ? "avatar bot large" : "avatar bot"} style={{ "--hue": hueOf(id) }} aria-hidden>
      <BotIcon size={large ? 20 : 14} />
    </span>
  );
}
