import { emit } from "./ipc";

let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * The windows told, once in 500 ms at most, that a team's PR reviews in the cloud, or their runs, changed (cloudBots.ts, as one's
 * changed here; remoteBoard.ts, as the cloud says so). A module of its own, so reading the team's board loads none of the rest.
 */
export function botsChanged(): void {
  timer ??= setTimeout(() => {
    timer = null;
    emit("cloud:bots-changed");
  }, 500);
}
