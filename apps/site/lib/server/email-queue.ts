import { timingSafeEqual } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { SUPABASE_URL } from "../supabase";
import { sendEmail, type EmailMessage, type EmailSettings } from "./resend";

/** An email that's due, as Postgres hands it over. A retry keeps its event_id and gets a new lease_id. */
export interface DueEmail {
  event_id: string;
  lease_id: string;
  email: string;
}

interface EmailQueue<T extends DueEmail> {
  /** Its database functions: claim_<name> takes the next one due, finish_<name> says whether it went. */
  name: "team_email" | "welcome_email";
  /** Goes before the event_id in the key Resend knows a repeat by. */
  key: string;
  /** What it says, or null for a kind it doesn't know. */
  message: (due: T) => EmailMessage | null;
}

function reply(status: number, sent = 0) {
  return Response.json({ sent }, { status, headers: { "Cache-Control": "no-store" } });
}

async function rpc(config: EmailSettings, name: string, args = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: config.service, Authorization: `Bearer ${config.service}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(4000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Email database call failed");
  return response.json();
}

// Only a server claim chooses the recipient and content. The lease changes on retry,
// but the Resend key stays the same if delivery succeeded and the acknowledgement failed.
async function deliver<T extends DueEmail>(config: EmailSettings, queue: EmailQueue<T>, due: T) {
  const { event_id, lease_id, email } = due;
  const message = event_id && lease_id ? queue.message(due) : null;
  if (!message) throw new Error("Invalid email claim");
  let sent = false;
  try {
    sent = await sendEmail(config, email, `${queue.key}/${event_id}`, message);
  } catch {
    // A timeout can occur after acceptance. Retry with the same idempotency key.
  }
  const finished = await rpc(config, `finish_${queue.name}`, { p_event_id: event_id, p_lease_id: lease_id, p_sent: sent });
  return finished === true && sent;
}

/** One run of a queue's cron job: sends what's due. Without settings, or on a preview, it claims nothing. */
export async function sendDueEmails<T extends DueEmail>(request: Request, config: EmailSettings | null, queue: EmailQueue<T>) {
  const secret = process.env.CRON_SECRET?.trim();
  const expected = Buffer.from("Bearer " + secret);
  const auth = Buffer.from(request.headers.get("authorization") ?? "");
  if (!secret || auth.length !== expected.length || !timingSafeEqual(auth, expected)) return reply(401);
  if (!config || process.env.VERCEL_ENV === "preview") return reply(503);

  // Leave room for a final claim, send and acknowledgement before the function times out.
  // Stop on a provider outage instead of burning every email's retry budget.
  const deadline = Date.now() + 40_000;
  let sent = 0;
  try {
    while (sent < 30 && Date.now() < deadline) {
      const rows: T[] = await rpc(config, `claim_${queue.name}`);
      if (!Array.isArray(rows) || rows.length > 1) return reply(502, sent);
      if (!rows.length) break;
      if (!await deliver(config, queue, rows[0])) return reply(502, sent);
      sent++;
      await pause(500);
    }
    return reply(200, sent);
  } catch {
    // Never echo a service credential, address or provider error to a caller or log.
    return reply(502, sent);
  }
}
