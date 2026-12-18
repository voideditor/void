import { createHash, randomBytes } from "node:crypto";
import { BillingError, billingOrigin, database, reply, stripeClient, uuid, type Store } from "./billing-store";
import { TeamBilling } from "./team-billing";

const secret = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const valid = (value: unknown): value is string => typeof value === "string" && /^[\w-]{43}$/.test(value);
const expired = () => new BillingError(401, "This link expired. Open Manage billing in Void again.");
const cookieName = (id: string) => "__Secure-void-billing-" + id;

export async function issueLink(db: Store, payer: string, team: string) {
  const code = secret();
  await db.issueLink(payer, team, digest(code));
  return reply({ url: billingOrigin() + "/billing#handoff=" + code });
}

// The desktop authenticates once. A web tab can only view this team's offer and start Checkout.
// Keep this separate from bearer auth, which also permits Stripe portal access and membership decisions.
export async function fromDesktop(request: Request, body: { action?: string; code?: string; teamId?: string } | null) {
  const { action, code, teamId } = body ?? {};
  if (action !== "redeem" && action !== "list" && action !== "checkout")
    throw new BillingError(401, "Sign in to manage billing.");
  if (request.headers.get("origin") !== billingOrigin() || request.headers.get("content-type")?.split(";")[0] !== "application/json")
    throw new BillingError(403, "Open billing from Void.");

  const db = database();
  let ticket;
  let session;
  if (action === "redeem") {
    if (!valid(code)) throw expired();
    session = secret();
    ticket = await db.link(digest(code), digest(session));
  } else {
    if (!uuid(teamId)) throw expired();
    const prefix = cookieName(teamId) + "=";
    const value = request.headers.get("cookie")?.split(/;\s*/).find(part => part.startsWith(prefix))?.slice(prefix.length);
    if (!valid(value)) throw expired();
    ticket = await db.link(digest(value));
    if (ticket && ticket.org_id !== teamId) throw expired();
  }
  if (!ticket) throw expired();
  const { org_id, payer_id } = ticket;
  if (action === "checkout") {
    return reply(await new TeamBilling(db, stripeClient()).checkout(org_id, payer_id));
  }

  const team = (await db.teams(payer_id)).find(t => t.id === org_id);
  if (!team || (team.status !== "free" && team.status !== "checkout"))
    throw new BillingError(409, "Billing changed. Reopen Manage billing in Void.");
  const { id, name, seats, status, trialEndsAt, freeMessagesLeft } = team;
  const response = reply({ teams: [{ id, name, seats, status, trialEndsAt, freeMessagesLeft }] });
  if (session) {
    response.headers.set("Set-Cookie", cookieName(id) + "=" + session +
      "; Path=/api/billing; Max-Age=600; HttpOnly; Secure; SameSite=Strict");
  }
  return response;
}
