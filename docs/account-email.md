# Account emails

Edit both messages in [templates.mjs](../supabase/auth/templates.mjs). The first line of each message sets its subject and heading. The following lines tell the recipient where to enter the code and what to do if they didn’t request it. Keep the single `{{ .Token }}` placeholder in the body.

| Subject | Who receives it | When |
| --- | --- | --- |
| Confirm your Void email | The address used to sign up | Email signup on desktop or web, a login attempt with an unconfirmed address, or a request for another confirmation code |
| Reset your Void password | The account’s email address | Forgot password in the desktop app, including a request for another reset code |

Supabase Auth issues and verifies the codes. Resend delivers them over SMTP. Void does not send a second copy. A confirmed password login or Google login needs neither message. The setup below leaves optional Supabase security notifications and all other templates alone.

## Review and apply

1. Run `node --test supabase/auth/configure.test.mjs` from the repository root. These checks use a simulated Auth API.
2. Use a separate test project first. Set `SUPABASE_ACCESS_TOKEN` for this shell only with your secret manager. Use an operator token for the [Supabase Management API](https://supabase.com/docs/reference/api/v1-update-auth-service-config). Keep this token out of the app, the site and source control.
3. Set `PROJECT_REF` to the intended Supabase project reference. Check the project with `node supabase/auth/configure.mjs "$PROJECT_REF"`. It reads the email settings and reports whether the templates match, whether the sender uses Resend and which optional security notifications are enabled. It does not send email. If confirmations are disabled or a Send Email hook handles delivery, review the project settings before proceeding.
4. Save the current subjects and bodies privately from the dashboard in case you need to restore them. Run `node supabase/auth/configure.mjs "$PROJECT_REF" --apply`. This patches only the two subjects and two HTML bodies, then reads them back for comparison. A website deployment does not update [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates).
5. Use an authorized test inbox to verify signup and code entry on each client, then try desktop password recovery. Allow for the [project's email cooldown and hourly quota](database-security.md#authentication). A matching configuration does not guarantee inbox delivery.

## Setting up a new sender

Void sends account emails from `auth@voideditor.com`. Reuse a Resend SMTP key only if it can send from
this domain. When changing domains, create a sending-only key scoped to the new domain if the existing
key is restricted to the previous one.

For a new project or a deliberate key rotation, verify the domain in Resend and create a separate sending-only key for Auth. Disable click and open tracking for these messages. Set `RESEND_AUTH_FROM_EMAIL` to the bare verified sender and `RESEND_AUTH_API_KEY` to the new key in the operator environment. Use `node supabase/auth/configure.mjs "$PROJECT_REF" --apply --smtp` only when you intend to replace the **project-wide SMTP settings** as well as those templates. It configures [Resend SMTP](https://resend.com/docs/send-with-supabase-smtp) with the sender name Void. Keep the old key available for rollback until you have verified delivery. Review the project’s [Auth rate limits](https://supabase.com/docs/guides/auth/auth-smtp) separately. The script preserves them.
