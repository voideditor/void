import test from "node:test";
import assert from "node:assert/strict";
import { configure } from "./configure.mjs";
import { authEmails } from "./templates.mjs";

const ref = "abcdefghijklmnopqrst";
const env = {
  SUPABASE_ACCESS_TOKEN: "test-operator-token",
  RESEND_AUTH_API_KEY: "re_test_secret",
  RESEND_AUTH_FROM_EMAIL: "auth@example.test",
};

function mock(initial = {}) {
  const saved = {
    external_email_enabled: true, mailer_autoconfirm: false, hook_send_email_enabled: false,
    smtp_host: "smtp.resend.com", smtp_port: "587", smtp_user: "resend", smtp_admin_email: "auth@example.test",
    mailer_notifications_password_changed_enabled: true, mailer_notifications_identity_linked_enabled: false,
    ...initial,
  };
  const writes = [];
  async function request(url, options) {
    assert.equal(url, `https://api.supabase.com/v1/projects/${ref}/config/auth`);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer " + env.SUPABASE_ACCESS_TOKEN);
    if (options.method === "PATCH") {
      const patch = JSON.parse(options.body);
      writes.push(patch);
      Object.assign(saved, patch);
      return new Response(null, { status: 204 });
    }
    assert.equal(options.method, "GET");
    assert.equal(options.body, undefined);
    return Response.json({ ...saved, smtp_pass: "redacted" });
  }
  return { request, writes };
}

test("signup and recovery use a single copyable Supabase OTP with no login link or subject token", () => {
  assert.deepEqual(Object.keys(authEmails), ["confirmation", "recovery"]);
  for (const { subject, html } of Object.values(authEmails)) {
    assert.match(subject, /Void/);
    assert.doesNotMatch(subject, /[{}\r\n]/);
    assert.doesNotMatch(html, /<(a|img|script)\b|https?:|\.ConfirmationURL|\.RedirectTo/i);
    assert.deepEqual(html.match(/{{.*?}}/g), ["{{ .Token }}"]);
    assert.match(html.replace("{{ .Token }}", "01234567"), />01234567</);
  }
});

test("check is read-only and returns only safe flags, the project reference and enabled notifications", async () => {
  const { request, writes } = mock();
  assert.deepEqual(await configure([ref], env, request), {
    project: ref, templatesMatch: false, resendConfigured: true, enabledSecurityNotifications: ["password_changed"],
  });
  assert.equal(writes.length, 0);
});

test("applying the templates preserves SMTP credentials and unrelated settings, and skips repeat writes", async () => {
  const { request, writes } = mock();
  for (let i = 0; i < 2; i++) assert.equal((await configure([ref, "--apply"], env, request)).templatesMatch, true);
  assert.deepEqual(writes, [{
    mailer_subjects_confirmation: authEmails.confirmation.subject,
    mailer_templates_confirmation_content: authEmails.confirmation.html,
    mailer_subjects_recovery: authEmails.recovery.subject,
    mailer_templates_recovery_content: authEmails.recovery.html,
  }]);
});

test("only explicit SMTP setup uses the dedicated sending secret", async () => {
  const { request, writes } = mock({ smtp_host: null });
  await assert.rejects(configure([ref, "--apply"], env, request), /SMTP settings/);
  await assert.rejects(configure([ref, "--apply", "--smtp"], { ...env, RESEND_AUTH_API_KEY: "" }, request), /RESEND_AUTH_API_KEY/);
  assert.equal(writes.length, 0);
  const result = await configure([ref, "--apply", "--smtp"], env, request);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].smtp_pass, env.RESEND_AUTH_API_KEY);
  assert.equal(writes[0].smtp_host, "smtp.resend.com");
  assert.equal(writes[0].smtp_port, "465");
  assert.equal(writes[0].smtp_user, "resend");
  assert.equal(writes[0].smtp_admin_email, env.RESEND_AUTH_FROM_EMAIL);
  assert.equal(result.resendConfigured, true);
  assert.doesNotMatch(JSON.stringify(result), /test_secret|test-operator-token|redacted/);
});

test("fail closed on unrelated destinations, conflicting Auth flows, and unverifiable saves", async () => {
  await assert.rejects(configure(["../another", "--apply"], env, mock().request), /Usage/);
  await assert.rejects(configure([ref, "--smtp"], env, mock().request), /Usage/);
  for (const conflict of [{ mailer_autoconfirm: true }, { external_email_enabled: false }, { hook_send_email_enabled: true }]) {
    const { request, writes } = mock(conflict);
    await assert.rejects(configure([ref, "--apply"], env, request), /Review/);
    assert.equal(writes.length, 0);
  }
  const stale = (url, init) => mock().request(url, init);
  await assert.rejects(configure([ref, "--apply"], env, stale), /Could not verify/);
  const refused = () => new Response(env.SUPABASE_ACCESS_TOKEN, { status: 403 });
  await assert.rejects(configure([ref, "--apply"], env, refused), /^Error: Supabase Auth GET failed\. Check access and review project settings before retrying\.$/);
});
