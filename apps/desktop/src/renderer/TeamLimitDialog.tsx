import { UsersRound } from "lucide-react";
import { useEffect } from "react";
import { monthlyTeamPrice, type BillingTeam, type TeamLimit } from "../shared/teams";
import { api, on } from "./api";
import { useConfirm, type Confirm } from "./ConfirmDialog";
import { followLink } from "./settingsLinks";
import { report } from "./ui/ErrorPopups";

function Quote({ seats }: { seats: number }) {
  return (
    <span className="team-quote">
      <UsersRound size={16} aria-hidden />
      <span>{seats} seats</span>
      <strong>{monthlyTeamPrice(seats)}/mo</strong>
    </span>
  );
}

async function promptForPlan(confirm: Confirm, limit: TeamLimit) {
  const { team } = limit;
  const plans = team.role === "owner" ? await api.billingTeams().catch(() => []) : [];
  const plan = plans.find((t) => t.id === team.id);
  if (plan?.status === "attention") {
    const manage = await confirm({
      title: "Check payment details",
      description: "To restore your Team plan, review the payment details in Stripe.",
      action: "Manage billing",
      cancel: "Not now",
    });
    if (manage) await api.openTeamBilling(team.id, "portal");
    return;
  }
  if (plan?.status === "active" || plan?.trialEndsAt) return; // Sync became available while we were checking.
  if (team.role !== "owner" || plan?.status === "manual") {
    const members = await confirm({
      title: "Free message limit reached",
      description: plan
        ? "To continue, please ask the owner of your project to check their dashboard."
        : "To continue syncing messages, please ask the owner of your project to upgrade.",
      action: "View team",
      cancel: "Not now",
    });
    if (members) followLink({ to: "team-members", teamId: team.id });
    return;
  }
  await offerUpgrade(confirm, limit, plan);
}

async function offerUpgrade(confirm: Confirm, limit: TeamLimit, plan: BillingTeam | undefined) {
  // The last teammate may have left since the sync limit was reported.
  const seats = plan?.seats ?? limit.seats;
  if (limit.seats < 2 || seats < 2) return;
  const upgrade = await confirm({
    title: "Free message limit reached",
    description: (
      <>
        To continue syncing messages, please upgrade to Team.
        <Quote seats={seats} />
      </>
    ),
    action: "Upgrade to Team",
    cancel: "Not now",
  });
  if (upgrade) await api.openTeamBilling(limit.team.id, "checkout");
}

export function TeamLimitDialog() {
  const confirm = useConfirm();
  useEffect(() => on("cloud:team-limit", (limit) => void promptForPlan(confirm, limit).catch(report)), [confirm]);
  return null;
}
