const long = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const narrow = new Intl.RelativeTimeFormat("en", { numeric: "always", style: "narrow" });
const UNITS = [
  ["year", 365 * 86400],
  ["month", 30 * 86400],
  ["week", 7 * 86400],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
] as const;

/** How long ago: "3 days ago", or where there's little room, "3d ago". */
export function ago(ms: number, short = false): string {
  const seconds = (ms - Date.now()) / 1000;
  for (const [unit, size] of UNITS) if (Math.abs(seconds) >= size) return (short ? narrow : long).format(Math.round(seconds / size), unit);
  return "just now";
}
