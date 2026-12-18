import { shell } from "electron";
import { z } from "zod";
import { cloudSession } from "./cloud";
import type { Handlers } from "./ipc";
import { APP_WEBSITE } from "./identity";

const Team = z.object({
  id: z.string(),
  name: z.string(),
  seats: z.int().positive(),
  status: z.enum(["free", "checkout", "active", "attention", "manual"]),
  trialEndsAt: z.iso.datetime({ offset: true }).nullish(),
  freeMessagesLeft: z.int().nonnegative().nullish(),
  requests: z.array(z.object({ userId: z.string(), name: z.string() })),
});
const Request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.enum(["checkout", "portal", "handoff"]), teamId: z.string() }),
  z.object({ action: z.enum(["approve", "decline"]), teamId: z.string(), userId: z.string(), seats: z.int().positive() }),
]);

// The checks' fake Supabase also stands in for the website. Never send a test session to production.
function endpoint() {
  if (!process.argv.includes("--mock-ai")) return `${APP_WEBSITE}/api/billing`;
  const fake = process.env.VOID_SUPABASE_URL;
  if (!fake || !/^http:\/\/127\.0\.0\.1:\d+$/.test(fake)) throw new Error("Billing isn’t available in this test.");
  return `${fake}/api/billing`;
}

/** Account tokens and browser links stay in the main process. The server authorizes each change. */
async function billing<T>(body: z.infer<typeof Request>, response: z.ZodType<T>): Promise<T> {
  const request = Request.parse(body);
  const cloud = cloudSession();
  const session = (await cloud?.client.auth.getSession())?.data.session;
  if (!cloud || !session || session.user.id !== cloud.me.id || cloud !== cloudSession()) throw new Error("Sign in to manage team billing.");
  if (request.action !== "list" && !cloud.teams.some((team) => team.id === request.teamId && team.role === "owner")) {
    throw new Error("Only a team owner can manage billing.");
  }
  const reply = await fetch(endpoint(), {
    method: "POST",
    redirect: "error",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(30_000),
  });
  const data: unknown = await reply.json().catch(() => null);
  if (cloud !== cloudSession()) throw new Error("Your account changed. Try again.");
  if (!reply.ok) {
    if (request.action === "handoff") throw new Error("Couldn’t open team billing. Please try again.");
    const error = z.object({ error: z.string() }).safeParse(data);
    throw new Error(error.data?.error ?? "Billing isn’t available right now.");
  }
  const result = response.safeParse(data);
  if (!result.success) throw new Error("Couldn’t read Void’s billing response.");
  return result.data;
}

/** Match the entire handoff URL before invoking the OS, without normalizing extra paths or parameters. */
function billingLink(action: "checkout" | "portal" | "handoff", url: string) {
  if (action === "handoff") {
    const prefix = `${APP_WEBSITE}/billing#handoff=`;
    if (!url.startsWith(prefix) || !/^[A-Za-z0-9_-]{43}$/.test(url.slice(prefix.length))) throw new Error("Invalid billing link.");
    return url;
  }
  const page = URL.parse(url);
  const origin = action === "checkout" ? "https://checkout.stripe.com" : "https://billing.stripe.com";
  if (page?.protocol !== "https:" || page.origin !== origin || page.username || page.password) throw new Error("Invalid Stripe link.");
  return page.href;
}

export const billingHandlers = {
  billingTeams: async () => (await billing({ action: "list" }, z.object({ teams: z.array(Team) }))).teams,
  openTeamBilling: async (teamId, action) => {
    const { url } = await billing({ action, teamId }, z.object({ url: z.string() }));
    const destination = billingLink(action, url);
    // An OS error may contain the URL, including a one-time sign-in credential.
    try {
      await shell.openExternal(destination);
    } catch {
      throw new Error("Couldn’t open billing in your browser.");
    }
  },
  reviewTeamRequest: async (teamId, action, userId, seats) => {
    await billing({ action, teamId, userId, seats }, z.object({ ok: z.literal(true) }));
  },
} satisfies Partial<Handlers>;
