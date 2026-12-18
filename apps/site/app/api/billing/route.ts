import { BillingError, database, failure, reply, stripeClient, uuid } from "../../../lib/server/billing-store";
import { TeamBilling } from "../../../lib/server/team-billing";
import { fromDesktop, issueLink } from "../../../lib/server/billing-link";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const authorization = request.headers.get("authorization");
    if (authorization === null) return await fromDesktop(request, body);
    const token = authorization.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw new BillingError(401, "Sign in to manage billing.");
    const db = database();
    const payer = await db.authenticate(token);
    if (body?.action === "list") return reply({ teams: await db.teams(payer) });
    if (!uuid(body?.teamId)) throw new BillingError(400, "Choose a team.");
    if (body.action === "handoff") return await issueLink(db, payer, body.teamId);
    const billing = new TeamBilling(db, stripeClient());
    const { action, teamId, userId, seats } = body;
    if (action === "checkout") return reply(await billing.checkout(teamId, payer));
    if (action === "portal") return reply(await billing.portal(teamId, payer));
    if ((action === "approve" || action === "decline") && uuid(userId) && Number.isSafeInteger(seats) && seats > 0)
      return reply(await billing.decide(teamId, payer, userId, seats, action === "approve"));
    throw new BillingError(400, "Invalid billing request.");
  } catch (error) {
    return failure(error);
  }
}
