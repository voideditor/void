import { BotIcon } from "../stateIcons";

/** The soft color a name picks, the same each time. */
function colorOf(name: string): string {
  let hue = 0;
  for (const c of name) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${hue} 45% 55%)`;
}

/** A person's initials, one or two, on a circle in a soft color their name picks, the same each time. */
export function Avatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word.charAt(0).toUpperCase())
      .join("") || "?";
  return (
    <span className="avatar" style={{ background: colorOf(name) }} aria-hidden>
      {initials}
    </span>
  );
}

/** A bot's face, where a person's would be: its robot in white, on a rounded square in the color its ID picks (its name changes). */
export function BotAvatar({ id }: { id: string }) {
  return (
    <span className="avatar bot" style={{ background: colorOf(id) }} aria-hidden>
      <BotIcon size={14} />
    </span>
  );
}
