export function address(value: unknown) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) return null;
  const email = value.trim();
  if (email.length > 254) return null;
  const [local, domain, ...extra] = email.split("@");
  if (extra.length || !domain || local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)) return null;
  const parts = domain.split(".");
  if (parts.length < 2 || !parts.every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) return null;
  return email;
}

export function emailSettings() {
  const key = process.env.RESEND_API_KEY?.trim();
  const sender = address(process.env.RESEND_FROM_EMAIL);
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return key && sender && service ? { key, sender, service } : null;
}

export type EmailSettings = NonNullable<ReturnType<typeof emailSettings>>;

// Resend accepts a single recipient. Never log provider responses, addresses or message bodies.
export async function sendEmail(config: EmailSettings, email: string, idempotencyKey: string,
  message: { subject: string; html: string; text: string }) {
  if (!address(email)) throw new Error("Invalid email address");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ from: `Void <${config.sender}>`, to: [email], ...message }),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) return false;
  const { id } = await response.json();
  return typeof id === "string" && id.length > 0;
}
