import { pathToFileURL } from "node:url";
import { authEmails } from "./templates.mjs";

function smtpSettings(env) {
  const sender = env.RESEND_AUTH_FROM_EMAIL?.trim();
  const key = env.RESEND_AUTH_API_KEY?.trim();
  if (!sender || !/^[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(sender) || !/^re_\S+$/.test(key ?? "")) {
    throw new Error("Set RESEND_AUTH_FROM_EMAIL and RESEND_AUTH_API_KEY for explicit SMTP setup.");
  }
  return {
    smtp_admin_email: sender, smtp_sender_name: "Void",
    smtp_host: "smtp.resend.com", smtp_port: "465", smtp_user: "resend", smtp_pass: key,
  };
}

function checkFlow(config) {
  if (config.external_email_enabled !== true || config.mailer_autoconfirm !== false) {
    throw new Error("Review Supabase email and confirmation settings. Void expects email signups to require a code.");
  }
  if (config.hook_send_email_enabled) throw new Error("A Supabase Send Email hook overrides SMTP. Review the hook first.");
}

function usesResend(config) {
  return config.smtp_host === "smtp.resend.com" && config.smtp_user === "resend"
    && !!config.smtp_admin_email && !!config.smtp_port;
}

// Never print Auth API responses, which can contain provider credentials.
export async function configure(args, env, request = fetch) {
  const [ref, mode, smtp] = args;
  if (!/^[a-z0-9]{20}$/.test(ref ?? "") || args.length > 3 ||
      (mode !== undefined && mode !== "--apply") || (smtp !== undefined && smtp !== "--smtp")) {
    throw new Error("Usage: node supabase/auth/configure.mjs <project-ref> [--apply [--smtp]]");
  }
  const token = env.SUPABASE_ACCESS_TOKEN?.trim();
  if (!token) throw new Error("Set SUPABASE_ACCESS_TOKEN in the operator environment.");

  const update = {};
  for (const [name, { subject, html }] of Object.entries(authEmails)) {
    update[`mailer_subjects_${name}`] = subject;
    update[`mailer_templates_${name}_content`] = html;
  }
  if (smtp) Object.assign(update, smtpSettings(env));

  async function config(method) {
    try {
      const response = await request(`https://api.supabase.com/v1/projects/${ref}/config/auth`, {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: method === "PATCH" ? JSON.stringify(update) : undefined,
        redirect: "error", signal: AbortSignal.timeout(15000),
      });
      if (response.ok) return method === "GET" ? await response.json() : null;
      throw new Error();
    } catch {
      throw new Error(`Supabase Auth ${method} failed. Check access and review project settings before retrying.`);
    }
  }

  let current = await config("GET");
  checkFlow(current);
  if (!smtp && !usesResend(current)) throw new Error("Review Supabase SMTP settings. Resend is not configured as expected.");
  const matches = () => Object.entries(update).every(([key, value]) => key === "smtp_pass" || current[key] === value);
  if (mode && (smtp || !matches())) {
    await config("PATCH");
    current = await config("GET");
    checkFlow(current);
    if (!usesResend(current) || !matches()) throw new Error("Could not verify the saved Supabase email settings.");
  }

  const extra = Object.keys(current).flatMap(key => {
    const event = /^mailer_notifications_([a-z_]+)_enabled$/.exec(key)?.[1];
    return event && current[key] === true ? [event] : [];
  });
  return { project: ref, templatesMatch: matches(), resendConfigured: usesResend(current), enabledSecurityNotifications: extra };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(await configure(process.argv.slice(2), process.env));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
