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

export interface EmailSettings {
  key: string;
  from: string;
  service: string;
}

export interface EmailMessage {
  subject: string;
  html: string;
  text: string;
}

function settings(apiKey: string | undefined, from: string | null): EmailSettings | null {
  const key = apiKey?.trim();
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return key && from && service ? { key, from, service } : null;
}

export function emailSettings() {
  const sender = address(process.env.RESEND_FROM_EMAIL);
  return settings(process.env.RESEND_API_KEY, sender && `Void <${sender}>`);
}

/**
 * The welcome email's, from Andrew. Its own domain, so spam complaints don't count against voideditor.com's, and its own
 * key, so it can move to a Resend account apart from the one sign-up codes go through.
 */
export function welcomeEmailSettings() {
  return settings(process.env.RESEND_WELCOME_API_KEY, "Andrew from Void <andrew@voideditor.co>");
}

// Resend accepts a single recipient. Never log provider responses, addresses or message bodies.
export async function sendEmail(config: EmailSettings, email: string, idempotencyKey: string, message: EmailMessage) {
  if (!address(email)) throw new Error("Invalid email address");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ from: config.from, to: [email], ...message }),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) return false;
  const { id } = await response.json();
  return typeof id === "string" && id.length > 0;
}
