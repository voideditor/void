import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Whether a webhook's X-Hub-Signature-256 is GitHub's signature of its body with the app's webhook secret ("sha256=" and the
 * body's HMAC SHA-256, in hex), compared in constant time.
 */
export function verifySignature(secret: string, body: string | Buffer, signature: string | undefined): boolean {
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
