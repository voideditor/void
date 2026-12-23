/**
 * A label's color: its dot on a session's board and sidebar rows (tokens.css, --label-*). No orange or blue: a row's asking
 * and new-to-you dots are those (the user's call, Dec 22: "they look identical to other states in the app").
 */
export const LABEL_COLORS = ["gray", "red", "yellow", "green", "teal", "purple", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/** Colors a label could have till Dec 22, each with the one nearest it still offered. */
const RETIRED: Partial<Record<string, LabelColor>> = { orange: "red", blue: "purple" };

const isColor = (color: unknown): color is LabelColor => LABEL_COLORS.some((c) => c === color);

/**
 * Labels as saved (labels.json), any malformed left out; one in a retired color (RETIRED), in its nearest if no other has
 * it, else in one no other has (in LABEL_COLORS' order, never gray, as a new one's), else its nearest still. Kept so till a
 * label's next saved.
 */
export function labelsFrom(saved: unknown): Label[] {
  if (!Array.isArray(saved)) return [];
  const kept = (saved as unknown[]).flatMap((label) => {
    if (typeof label !== "object" || label === null) return [];
    const { id, name, color } = label as { id?: unknown; name?: unknown; color?: unknown };
    return typeof id === "string" && typeof name === "string" && typeof color === "string" && (isColor(color) || RETIRED[color] !== undefined) ? [{ id, name, color }] : [];
  });
  const taken = new Set<string>(kept.map((l) => l.color));
  return kept.map(({ id, name, color }) => {
    if (isColor(color)) return { id, name, color };
    const near = RETIRED[color] ?? "gray";
    const now = taken.has(near) ? (LABEL_COLORS.find((c) => c !== "gray" && !taken.has(c)) ?? near) : near;
    taken.add(now);
    return { id, name, color: now };
  });
}

/** A label sessions are put under: its name (in menus) and its color (the dot on their rows). Every project's alike. */
export interface Label {
  id: string;
  name: string;
  color: LabelColor;
}

/** The app state's part of them (AppState extends it). */
export interface LabelsState {
  /** The labels sessions can be put under, in the order made. */
  labels?: Label[];
}
