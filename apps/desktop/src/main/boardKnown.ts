// Whose board to show isn't known at once: who's signed in is, but their team's read from the cloud, or as it was kept from
// last time (cloud.json). A state read before then has no team, so it's wrong: every project here, whichever team's, and none
// of its chats (state.ts, renderer/queries.ts ofTeam). So none is read till it's known, however long that takes, the window
// loading meanwhile (the user's call, Dec 23: "it should show as loading until it gets everything it needs").

let known = (): boolean => true;
const waiting: (() => void)[] = [];

/** How to tell whether it's known, now or any time after: cloud.ts gives it. */
export const boardKnownWhen = (check: () => boolean): void => void (known = check);

/** It may be known now: what waited for it goes on, if so. */
export function boardFound(): void {
  if (known()) for (const go of waiting.splice(0)) go();
}

/** Once it's known. */
export async function firstBoard(): Promise<void> {
  while (!known()) await new Promise<void>((go) => waiting.push(go));
}
