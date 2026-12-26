import { sendDueEmails, type DueEmail } from "../../../../lib/server/email-queue";
import { teamEmail } from "../../../../lib/server/email-templates";
import { emailSettings } from "../../../../lib/server/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface Notice extends DueEmail {
  kind: "trial_ending" | "sync_paused";
  team_name: string;
  trial_ends_at: string;
}

export function GET(request: Request) {
  return sendDueEmails<Notice>(request, emailSettings(), {
    name: "team_email",
    key: "void-team",
    message: ({ kind, team_name, trial_ends_at }) =>
      kind === "trial_ending" || kind === "sync_paused" ? teamEmail(kind, team_name, trial_ends_at) : null,
  });
}
