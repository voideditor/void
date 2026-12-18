import { timingSafeEqual } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { SUPABASE_URL } from "../../../../lib/supabase";
import { teamEmail } from "../../../../lib/server/email-templates";
import { emailSettings, sendEmail, type EmailSettings } from "../../../../lib/server/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface Notice {
  event_id: string;
  lease_id: string;
  kind: "trial_ending" | "sync_paused";
  email: string;
  team_name: string;
  trial_ends_at: string;
}

function reply(status: number, sent = 0) {
  return Response.json({ sent }, { status, headers: { "Cache-Control": "no-store" } });
}

async function rpc(config: EmailSettings, name: "claim_team_email" | "finish_team_email", args = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: config.service, Authorization: `Bearer ${config.service}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(4000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Team email database call failed");
  return response.json();
}

// Only a server claim chooses the recipient and content. The lease changes on retry,
// but the Resend key stays the same if delivery succeeded and the acknowledgement failed.
async function deliver(config: EmailSettings, notice: Notice) {
  const { event_id, lease_id, kind, email, team_name, trial_ends_at } = notice;
  if (!event_id || !lease_id || (kind !== "trial_ending" && kind !== "sync_paused")) {
    throw new Error("Invalid team email claim");
  }
  let sent = false;
  try {
    sent = await sendEmail(config, email, "void-team/" + event_id, teamEmail(kind, team_name, trial_ends_at));
  } catch {
    // A timeout can occur after acceptance. Retry with the same idempotency key.
  }
  const finished = await rpc(config, "finish_team_email", { p_event_id: event_id, p_lease_id: lease_id, p_sent: sent });
  return finished === true && sent;
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const expected = Buffer.from("Bearer " + secret);
  const auth = Buffer.from(request.headers.get("authorization") ?? "");
  if (!secret || auth.length !== expected.length || !timingSafeEqual(auth, expected)) return reply(401);
  const config = emailSettings();
  if (!config || process.env.VERCEL_ENV === "preview") return reply(503);

  // Leave room for a final claim, send and acknowledgement before the function times out.
  // Stop on a provider outage instead of burning every team's retry budget.
  const deadline = Date.now() + 40_000;
  let sent = 0;
  try {
    while (sent < 30 && Date.now() < deadline) {
      const rows: Notice[] = await rpc(config, "claim_team_email");
      if (!Array.isArray(rows) || rows.length > 1) return reply(502, sent);
      if (!rows.length) break;
      if (!await deliver(config, rows[0])) return reply(502, sent);
      sent++;
      await pause(500);
    }
    return reply(200, sent);
  } catch {
    // Never echo a service credential, address or provider error to a caller or log.
    return reply(502, sent);
  }
}
