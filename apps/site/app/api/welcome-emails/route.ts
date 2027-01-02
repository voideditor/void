import { sendDueEmails, type DueEmail } from "../../../lib/server/email-queue";
import { welcomeEmail } from "../../../lib/server/email-templates";
import { welcomeEmailSettings } from "../../../lib/server/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Accounts are due theirs 20 minutes after they're confirmed (welcome_email.sql), and this runs every five.
export function GET(request: Request) {
  return sendDueEmails<DueEmail & { name: string | null }>(request, welcomeEmailSettings(), {
    name: "welcome_email",
    key: "void-welcome",
    message: ({ name }) => welcomeEmail(name),
  });
}
