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

const timeOf = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });
const dayOf = new Intl.DateTimeFormat("en", { weekday: "short" });
const dateOf = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

/** When something's to come: "3:10 PM" today, "Sat 6:00 AM" in the next six days, else "Jan 3". */
export function comingAt(ms: number): string {
  const today = new Date();
  if (new Date(ms).toDateString() === today.toDateString()) return timeOf.format(ms);
  return ms - today.getTime() < 6 * 86400_000 ? `${dayOf.format(ms)} ${timeOf.format(ms)}` : dateOf.format(ms);
}

const yearOf = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

/**
 * When something was sent, as comingAt says what's to come, its time always there: "3:10 PM" today, "Mon 3:10 PM" in the six days
 * before, else "Dec 3, 3:10 PM" ("Dec 3, 2025, 3:10 PM" in another year).
 */
export function sentAt(ms: number): string {
  const today = new Date();
  if (new Date(ms).toDateString() === today.toDateString()) return timeOf.format(ms);
  if (today.getTime() - ms < 6 * 86400_000) return `${dayOf.format(ms)} ${timeOf.format(ms)}`;
  return `${(new Date(ms).getFullYear() === today.getFullYear() ? dateOf : yearOf).format(ms)}, ${timeOf.format(ms)}`;
}

/** How long ago: "3 days ago", or where there's little room, "3d ago". */
export function ago(ms: number, short = false): string {
  const seconds = (ms - Date.now()) / 1000;
  for (const [unit, size] of UNITS) if (Math.abs(seconds) >= size) return (short ? narrow : long).format(Math.round(seconds / size), unit);
  return "just now";
}
