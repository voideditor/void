/** A label's color: its dot on a session's board and sidebar rows (tokens.css, --label-*). */
export const LABEL_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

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
