import type { GitHub } from "./github";
import { errorText, log } from "./log";
import type { BotMatch } from "./types";

/** A person's permissions on a repository, as GitHub gives them, that read it: all but none. */
const READ = new Set(["read", "triage", "write", "maintain", "admin"]);

/**
 * The bots whose people can all read the repository: each of a bot's readers (its project's creator, its last editor) has a
 * verified GitHub account whose permission on the repository is read or more. A bot with none, with one who has no verified
 * account, or with one whose permission is none, unknown to GitHub (404) or couldn't be had, is left out. Each login's asked
 * about once.
 */
export async function readableBots(bots: BotMatch[], github: () => Promise<Pick<GitHub, "permission">>, where: { repo: string; pr: number }): Promise<BotMatch[]> {
  const answers = new Map<string, Promise<boolean>>();
  const reads = (login: string, id: number): Promise<boolean> => {
    // GitHub's logins are the same whatever their case.
    const key = `${login.toLowerCase()}:${id}`;
    let answer = answers.get(key);
    if (!answer) {
      answer = (async () => READ.has(await (await github()).permission(where.repo, login, id)))().catch((error) => {
        log("couldn’t check a reader’s access", { ...where, login, error: errorText(error) });
        return false;
      });
      answers.set(key, answer);
    }
    return answer;
  };
  const read = await Promise.all(
    bots.map(async (bot) => {
      const readers: unknown[] = Array.isArray(bot.readers) ? bot.readers : [];
      const logins = readers.filter((login): login is string => typeof login === "string" && login !== "");
      const ids = bot.reader_ids;
      if (logins.length !== 2 || readers.length !== 2 || !Array.isArray(ids) || ids.length !== 2 || !ids.every(Number.isSafeInteger)) return false;
      return (await Promise.all(logins.map((login, i) => reads(login, ids[i]!)))).every(Boolean);
    }),
  );
  return bots.filter((bot, i) => {
    if (!read[i]) log("no run for a bot: its people can’t all read the repository", { ...where, bot: bot.bot_id, project: bot.project_id, readers: bot.readers });
    return read[i];
  });
}
