import { createContext, useContext, useReducer, useState } from "react";

/**
 * The chat ends with its going reply's activity line (ActivityLine), which alone has the cube: a run still going in a reply,
 * or a message being sent, keeps its own icon. Where there's no such line (a run's page, an agent's), a running run has it.
 */
export const ActivityAtEnd = createContext(false);

/** The runs a chat has open, by their first call's ID: one opened on the activity line is still open in its reply, and back. */
export const OpenRuns = createContext<Set<string> | null>(null);

/**
 * Whether a run's open, closed at first wherever it is (a background agent's or a review's page too: the user's call, Dec 22,
 * "keep them open collapsed"): kept with its chat's (OpenRuns) by its first call's ID; with none (a run's page), its own.
 */
export function useRunOpen(id: string | undefined): [boolean, (open: boolean) => void] {
  const runs = useContext(OpenRuns);
  const [own, setOwn] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  if (!runs || !id) return [own, setOwn];
  const set = (open: boolean) => {
    if (open) runs.add(id);
    else runs.delete(id);
    redraw();
  };
  return [runs.has(id), set];
}
