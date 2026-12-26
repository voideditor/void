import { siteUrl } from "../site-url";

// The HTML and plain-text versions use the same copy. Never put credentials in an email URL.
export function downloadEmail() {
  return message({
    subject: "Your Void download link",
    heading: "Download Void",
    body: "You asked us to send you a reminder email to download Void, so here we are! Whenever you’re ready, just follow the link below.",
    button: "Go to download",
    url: siteUrl + "/",
    footer: "If you didn’t request this link, you can ignore this email.",
  });
}

export function teamEmail(kind: "trial_ending" | "sync_paused", teamName: string, trialEnd: string) {
  // Keep user-provided names out of headers and links.
  const team = teamName.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim() || "your team";
  const billing = { button: "Manage billing", url: siteUrl + "/billing" };
  if (kind === "trial_ending") {
    const end = new Date(trialEnd).toLocaleString("en-US", {
      timeZone: "UTC", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    });
    return message({
      subject: "Your Void Team trial ends soon",
      heading: "Your Team trial ends soon",
      body: `The free trial for ${team} ends on ${end} UTC. After that, syncing new messages requires an upgrade to the Team plan.`,
      footer: "You won’t be charged automatically, and you can always continue using Void locally without upgrading.",
      ...billing,
    });
  }
  return message({
    subject: "Message sync is paused for your Void team",
    heading: "Team sync is paused",
    body: `${team} has finished its free trial. You can continue working locally for free. Resuming team sync requires an upgrade to the Team plan.`,
    footer: "You’re receiving this because you own this team in Void.",
    ...billing,
  });
}

/** Andrew's words to a new account, as he'd type them in Gmail: no heading, button or footer. */
export function welcomeEmail(name: string | null) {
  const hi = `Hi ${firstName(name) ?? "there"},`;
  const asks = " Devs, and I saw that you recently signed up for the app. I wanted to ask where you found Void, and what you were hoping to get out of it! (was it swarms, or free models, or something else?)";
  const helps = "Super helpful to the team, even if it's just a few words :)";
  return {
    subject: "Where did you find Void?",
    text: [hi, `I'm one of the Void <${siteUrl}>${asks}`, helps, "Best,\nAndrew @ Void"].join("\n\n"),
    html: [escapeHtml(hi), `I'm one of the <a href="${siteUrl}">Void</a>${asks}`, helps, "Best,<br>Andrew @ Void"]
      .map(paragraph => `<p>${paragraph}</p>`).join("\n"),
  };
}

// Google gives a full name, in whatever case it was typed: "john" and "JOHN" become John, "AJ" and "McKenna" stay.
// Null for a handle, a title or an initial.
function firstName(full: string | null) {
  const first = full?.trim().split(/\s+/)[0] ?? "";
  if (!/^\p{L}[\p{L}\p{M}'’-]{1,29}$/u.test(first)) return null;
  const lower = first.toLowerCase();
  if (first !== lower && (first !== first.toUpperCase() || first.length < 3)) return first;
  return lower.replace(/(?<![\p{L}\p{M}])[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/gu, letter => letter.toUpperCase());
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function message({ subject, heading, body, button, url, footer }: {
  subject: string; heading: string; body: string; button: string; url: string; footer: string;
}) {
  const text = [heading, body, button + "\n" + url, footer].join("\n\n");
  const html = `<div lang="en" style="max-width:460px;margin:32px auto;font:16px/1.5 -apple-system,BlinkMacSystemFont,Arial,sans-serif">
  <h1 style="font-size:26px;line-height:1.2">${escapeHtml(heading)}</h1>
  <p style="overflow-wrap:anywhere">${escapeHtml(body)}</p>
  <p style="margin:28px 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:11px 22px;background:#111;color:white;border-radius:8px;text-decoration:none">${escapeHtml(button)}</a></p>
  <p style="font-size:14px;color:#666">${escapeHtml(footer)}</p>
</div>`;
  return { subject, text, html };
}
