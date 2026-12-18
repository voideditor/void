/** A person's initials, one or two, on a circle in a soft color their name picks, the same each time. */
export function Avatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word.charAt(0).toUpperCase())
      .join("") || "?";
  let hue = 0;
  for (const c of name) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return (
    <span className="avatar" style={{ background: `hsl(${hue} 45% 55%)` }} aria-hidden>
      {initials}
    </span>
  );
}

/** Everyone, where a person could be picked and none is (the board's who-made-them filter): E on green, no one's color. */
export function EveryoneAvatar() {
  return (
    <span className="avatar everyone" aria-hidden>
      E
    </span>
  );
}
