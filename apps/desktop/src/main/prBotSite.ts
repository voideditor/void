import { setTimeout as delay } from "node:timers/promises";
import type { z } from "zod";
import { cloudSession } from "./cloud";
import { APP_WEBSITE } from "./identity";

/** What the website does on a pull request as Void's GitHub App, whose key it has (apps/site's /api/pr-bot-comment and /api/pr-bot-check). */
type Route = "pr-bot-comment" | "pr-bot-check";

// The checks' fake Supabase also stands in for the website. Never send a test session to production.
function endpoint(route: Route): string | null {
  if (!process.argv.includes("--mock-ai")) return `${APP_WEBSITE}/api/${route}`;
  const fake = process.env.VOID_SUPABASE_URL;
  return fake && /^http:\/\/127\.0\.0\.1:\d+$/.test(fake) ? `${fake}/api/${route}` : null;
}

/** A team's review (its id), shown as the app; null, it can't be (the app isn't on the repository, or this account can't write to it). */
export async function byApp<T>(route: Route, review: string, answer: z.ZodType<T>): Promise<T | null> {
  const [cloud, to] = [cloudSession(), endpoint(route)];
  const session = (await cloud?.client.auth.getSession())?.data.session;
  if (!to || !cloud || !session || session.user.id !== cloud.me.id) return null;
  // Asked again, it's the same comment or check: the server knows which review's it is.
  for (let tries = 0; tries < 3; tries++) {
    if (tries > 0) await delay(2000 * tries);
    const reply = await fetch(to, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ review }),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (reply?.ok) {
      const said = answer.safeParse(await reply.json().catch(() => null));
      if (said.success) return said.data;
    } else if (reply && reply.status < 500 && reply.status !== 429) return null;
  }
  return null;
}
