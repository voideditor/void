import { app } from "electron";

/**
 * One copy of the app to a data folder, its lock the folder's (openStore set it). Another copy given the same folder (a
 * checkout's started beside the installed app: `pnpm --filter @void/desktop start`) goes before it starts: its start would take
 * every reply going here for one a quit had cut off, and stop them all at once (Dec 31, it did). Opening the app again brings this
 * one forward (`onSecond`, with what it was opened with); one given a folder of its own (VOID_DATA_DIR) starts beside it.
 */
export function oneCopy(onSecond: (argv: string[]) => void): void {
  if (!app.requestSingleInstanceLock()) {
    console.error("Void is already running with this data folder; set VOID_DATA_DIR to run this copy beside it.");
    app.exit(0);
    return;
  }
  app.on("second-instance", (_event, argv) => onSecond(argv));
}
