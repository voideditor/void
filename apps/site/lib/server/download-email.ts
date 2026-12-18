import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { siteUrl } from "../site-url";
import { SUPABASE_URL } from "../supabase";

function address(value: unknown) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) return null;
  const email = value.trim();
  if (email.length > 254) return null;
  const [local, domain, ...extra] = email.split("@");
  if (extra.length || !domain || local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)) return null;
  const parts = domain.split(".");
  if (parts.length < 2 || !parts.every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) return null;
  return email;
}

function settings() {
  const key = process.env.RESEND_API_KEY?.trim();
  const sender = address(process.env.RESEND_FROM_EMAIL);
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return key && sender && service ? { key, sender, service } : null;
}

export const downloadEmailEnabled = () => settings() !== null;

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
  const config = settings();
  if (!config) return reply(503);
  const { key, service, sender } = config;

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
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `void-download/${recipientId}/${Math.floor(Date.now() / 300_000)}`,
      },
      body: JSON.stringify({
        from: `Void <${sender}>`,
        to: [email],
        subject: "Your Void download link",
        text: `Open ${siteUrl}/ on your computer and choose Download to install Void for macOS, Windows, or Linux.\n\nIf you didn’t request this link, you can ignore this email.`,
        html: `<div style="max-width:460px;margin:32px auto;font:16px/1.5 -apple-system,BlinkMacSystemFont,Arial,sans-serif">
          <h1 style="font-size:26px">Download Void</h1>
          <p>Open this link on your computer and choose Download to install Void for macOS, Windows, or Linux.</p>
          <p style="margin:28px 0"><a href="${siteUrl}/" style="display:inline-block;padding:11px 22px;background:#111;color:white;border-radius:8px;text-decoration:none">Open Void’s website</a></p>
          <p style="color:#737373;font-size:13px">If you didn’t request this link, you can ignore this email.</p>
        </div>`,
      }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (!response.ok || !(await response.json())?.id) return reply(503);
    return reply(200);
  } catch {
    // Do not log email addresses, the request, or provider error bodies.
    return reply(503);
  }
}
