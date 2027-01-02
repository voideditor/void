let timer: ReturnType<typeof setTimeout> | null = null;
let listener = () => {};
/** Told that the team's PR bots, or their reviews, may have changed. */
export const onBotsChanged = (to: () => void): void => void (listener = to);

/**
 * That a team's PR bots in the cloud, or their reviews, changed, said once in 500 ms at most (teamPrBots.ts, as one's changed here;
 * remoteBoard.ts, as the cloud says so). A module of its own, so reading the team's board loads none of the rest.
 */
export function botsChanged(): void {
  timer ??= setTimeout(() => {
    timer = null;
    listener();
  }, 500);
}
