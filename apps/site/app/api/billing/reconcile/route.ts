import { timingSafeEqual } from "node:crypto";
import { database, failure, reply, required, stripeClient } from "../../../../lib/server/billing-store";
import { TeamBilling } from "../../../../lib/server/team-billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Membership removals can't depend on the departing user's device. Database triggers enqueue
// changes in the same transaction. Successful writes advance next_check_at, failures stay due.
export async function GET(request: Request) {
  try {
    const expected = Buffer.from("Bearer " + required("CRON_SECRET"));
    const auth = Buffer.from(request.headers.get("authorization") ?? "");
    if (expected.length !== auth.length || !timingSafeEqual(expected, auth)) return reply({ error: "Unauthorized" }, 401);
    const db = database();
    const billing = new TeamBilling(db, stripeClient());
    const due = await db.due();
    let failed = 0;
    for (let i = 0; i < due.length; i += 5) {
      const results = await Promise.allSettled(due.slice(i, i + 5).map(org => billing.refresh(org)));
      for (const result of results) {
        if (result.status === "rejected") {
          failure(result.reason);
          failed++;
        }
      }
    }
    return reply({ checked: due.length, failed }, failed ? 502 : 200);
  } catch (error) {
    return failure(error);
  }
}
