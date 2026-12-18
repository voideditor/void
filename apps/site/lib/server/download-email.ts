import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { downloadEmail } from "./email-templates";
import { address, emailSettings, sendEmail } from "./resend";
import { SUPABASE_URL } from "../supabase";

// Bind quotas to an opaque address or network without storing either in Postgres.
// Vercel sets this header. Other hosts share a single bucket until a trusted proxy is configured.
function network(headers: Headers) {
  const ip = headers.get("x-vercel-forwarded-for")?.trim();
  if (!ip || !isIP(ip)) return "shared";
  if (isIP(ip) === 4) return ip;
  const groups = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const start = groups[0] ? groups[0].split(":") : [];
  const end = groups[1]?.split(":") ?? [];
  return [...start, ...Array(8 - start.length - end.length).fill("0"), ...end].slice(0, 4).join(":");
}

function limitKey(secret: string, scope: string, value: string) {
  const hash = createHmac("sha256", secret).update(`download-email/${scope}/${value}`).digest("hex");
  return [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join("-");
}

function reply(status: number, retry?: number) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (retry) headers.set("Retry-After", String(retry));
  return Response.json({ ok: status === 200 }, { status, headers });
}

async function recipient(request: Request) {
  if (!request.body) return null;
  if (Number(request.headers.get("content-length")) > 1024) return reply(413);
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let json = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024) {
        await reader.cancel();
        return reply(413);
      }
      json += decoder.decode(value, { stream: true });
    }
    return address(JSON.parse(json + decoder.decode())?.email);
  } catch {
    return null;
  }
}

export async function sendDownloadEmail(request: Request) {
  // Next normalizes loopback IPs to localhost in request.url. Keep the browser's host and port.
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  if (request.headers.get("origin") !== `${url.protocol}//${host}`) return reply(403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return reply(415);
  const email = await recipient(request);
  if (email instanceof Response) return email;
  if (!email) return reply(400);
  const config = emailSettings();
  if (!config) return reply(503);
  const { service } = config;

  try {
    const recipientId = limitKey(service, "recipient", email.toLowerCase());
    const reservation = await fetch(`${SUPABASE_URL}/rest/v1/rpc/reserve_download_email`, {
      method: "POST",
      headers: { apikey: service, Authorization: `Bearer ${service}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_recipient: recipientId, p_network: limitKey(service, "network", network(request.headers)) }),
      signal: AbortSignal.timeout(4000),
      redirect: "error",
    });
    if (!reservation.ok) {
      if (reservation.status === 429) {
        const error = await reservation.json();
        if (error.code === "PT429") return reply(429, Number(error.details) || 60);
      }
      return reply(503);
    }

    // Never include the requesting page's URL. It might hold an invitation or billing credential.
    const id = `void-download/${recipientId}/${Math.floor(Date.now() / 300_000)}`;
    return reply(await sendEmail(config, email, id, downloadEmail()) ? 200 : 503);
  } catch {
    // Do not log email addresses, the request, or provider error bodies.
    return reply(503);
  }
}
