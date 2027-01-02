/**
 * Groups, shown or not: off for now (the user's call, Dec 26: "can u tempo remove the tags for a bit completely"). Off, no tag, menu,
 * filter or agent's tool has them, a tag's room in a row left empty; what's in which group is kept.
 */
export const GROUPS_ON: boolean = false;

/**
 * Where a session's status is in its row, on the board and in the sidebar: last, under its ⋯ (the user's call, Dec 26, having tried
 * it first twice), or first, in the room its group's tag has while groups are shown (so never with them).
 */
export const STATUS_FIRST: boolean = false;

/**
 * A group's color (tokens.css, --label-*): flat, the same in light and dark (the user's call, Dec 23: "colors shouldnt be
 * gradient just simple color"); a rainbow, then gray. Its tag's, or its status symbol's.
 */
export const LABEL_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/**
 * A group's look (ui/GroupIcon.tsx): a tag in its color (the user's call, Dec 23: "a solid tag symbol like a bag tag super
 * simple, rounded design"), or a status symbol, a ring as GitHub draws its own: Backlog's dashed, Todo's empty, In progress's
 * with a dot in it, Done's with a check, Canceled's with an ×.
 */
export const LABEL_ICONS = ["tag", "backlog", "todo", "progress", "done", "canceled"] as const;
export type LabelIcon = (typeof LABEL_ICONS)[number];

/**
 * A label sessions are put under (a group, on screen): its look (on their rows) and its title (`name`, maybe none: in its
 * picker's field and the look's tooltip). One to a look: a status symbol's color is its own (Done's green, Canceled's red, the
 * others none), whatever's saved.
 */
export interface Label {
  id: string;
  name: string;
  color: LabelColor;
  icon: LabelIcon;
}

/** A group's look alone, a group picked by it. */
export type Look = Pick<Label, "icon" | "color">;

/** A look's color as it's drawn: a tag's own; a status symbol's none (`--muted`, as every icon's), but Done's green and Canceled's red. */
export const tintOf = (look: Look): LabelColor | undefined => {
  if (look.icon === "tag") return look.color;
  if (look.icon === "done") return "green";
  return look.icon === "canceled" ? "red" : undefined;
};

/** Whether two looks are one: a tag's by its color too, a status symbol's by itself. */
export const sameLook = (a: Look, b: Look): boolean => a.icon === b.icon && (a.icon !== "tag" || a.color === b.color);

/** The status symbols, each named as its group is at first (its color its drawn one's: GroupIcon's tintOf). */
export const SYMBOLS: (Look & { name: string })[] = [
  { icon: "backlog", color: "gray", name: "Backlog" },
  { icon: "todo", color: "gray", name: "Todo" },
  { icon: "progress", color: "gray", name: "In progress" },
  { icon: "done", color: "green", name: "Done" },
  { icon: "canceled", color: "red", name: "Canceled" },
];

/**
 * A look's own name, its group's title till it's given one (the user's call, Dec 23: "the default names of the tags should appear
 * in title should be preset to default (either the color name or the linera status name)"): its color's ("Red"), or its status's
 * ("Backlog").
 */
export const lookName = (look: Look): string => (look.icon === "tag" ? `${look.color.charAt(0).toUpperCase()}${look.color.slice(1)}` : (SYMBOLS.find((s) => s.icon === look.icon)?.name ?? ""));

/** A group's title: its name, else its look's own. */
export const titleOf = (label: Label): string => label.name || lookName(label);

/**
 * Every look a group can have, as its picker shows them (the user's call, Dec 23: "just shw all of the icon colors that you can
 * ever pick (linear, colors) in 1-2 rows and you can give each one a particular title"): a tag in each color, then the status
 * symbols.
 */
export const LOOKS: Look[] = [...LABEL_COLORS.map((color): Look => ({ icon: "tag", color })), ...SYMBOLS.map(({ icon, color }) => ({ icon, color }))];

/**
 * The groups everyone starts with, till they've saved their own (the user's call, Dec 23): the statuses, then Important (a red
 * tag) and Save for later (a blue one). Their ids are their own, so a session put in one before any's saved stays in it.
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
 * groups had looks is a tag; one in a color not offered, gray. (Orange and blue, offered again, are as they were saved.) Two of
 * one look (made before a look was a group) both kept: its picker picks the first.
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
