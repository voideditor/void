/**
 * A group's color (tokens.css, --label-*): flat, the same in light and dark (the user's call, Dec 23: "colors shouldnt be
 * gradient just simple color"); a rainbow, then gray. Its tag's, or its status symbol's.
 */
export const LABEL_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/**
 * A group's look (ui/GroupIcon.tsx): a tag (the user's call, Dec 23: "a solid tag symbol like a bag tag super simple, rounded
 * design"), or one of Linear's status symbols: backlog's dashed circle, todo's empty one, in progress's half filled, done's
 * check and canceled's ×.
 */
export const LABEL_ICONS = ["tag", "backlog", "todo", "progress", "done", "canceled"] as const;
export type LabelIcon = (typeof LABEL_ICONS)[number];

/** A label sessions are put under (a group, on screen): its name (in menus), and its look in its color (on their rows). */
export interface Label {
  id: string;
  name: string;
  color: LabelColor;
  icon: LabelIcon;
}

/** A group's look alone: what's picked to make one. */
export type Look = Pick<Label, "icon" | "color">;

/** The status symbols to pick from, each in its own color (Linear's), named as its group is at first. */
export const SYMBOLS: (Look & { name: string })[] = [
  { icon: "backlog", color: "gray", name: "Backlog" },
  { icon: "todo", color: "gray", name: "Todo" },
  { icon: "progress", color: "yellow", name: "In progress" },
  { icon: "done", color: "purple", name: "Done" },
  { icon: "canceled", color: "gray", name: "Canceled" },
];

/**
 * The groups everyone starts with, till they've saved their own (the user's call, Dec 23): Linear's statuses, then Important
 * (a red tag) and Save for later (a blue one). Their ids are their own, so a session put in one before any's saved stays in it.
 */
export const DEFAULT_LABELS: readonly Label[] = [
  ...SYMBOLS.map(({ name, ...look }) => ({ id: name.toLowerCase().replaceAll(" ", "-"), name, ...look })),
  { id: "important", name: "Important", color: "red", icon: "tag" },
  { id: "save-for-later", name: "Save for later", color: "blue", icon: "tag" },
];

const isColor = (color: unknown): color is LabelColor => LABEL_COLORS.some((c) => c === color);
const isIcon = (icon: unknown): icon is LabelIcon => LABEL_ICONS.some((i) => i === icon);

/**
 * Labels as saved (labels.json): none saved yet, the defaults; else every one with an id and a name, as it was. One from before
 * groups had looks is a tag; one in a color not offered, gray. (Orange and blue, offered again, are as they were saved.)
 */
export function labelsFrom(saved: unknown): Label[] {
  if (saved === null || saved === undefined) return DEFAULT_LABELS.map((label) => ({ ...label }));
  if (!Array.isArray(saved)) return [];
  return (saved as unknown[]).flatMap((label) => {
    if (typeof label !== "object" || label === null) return [];
    const { id, name, color, icon } = label as Partial<Record<keyof Label, unknown>>;
    if (typeof id !== "string" || typeof name !== "string") return [];
    return [{ id, name, color: isColor(color) ? color : "gray", icon: isIcon(icon) ? icon : "tag" }];
  });
}

/** The app state's part of them (AppState extends it). */
export interface LabelsState {
  /** The labels sessions can be put under, in the order made. */
  labels?: Label[];
}
