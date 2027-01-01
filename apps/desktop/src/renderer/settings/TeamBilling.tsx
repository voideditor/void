import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { monthlyTeamPrice, type BillingTeam, type CloudState } from "../../shared/teams";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { Avatar } from "../ui/Avatar";
import { showError } from "../ui/ErrorPopups";
import { Setting } from "./ProjectSettings";

export const billingKey = ["team-billing"];
export const billingQuery = (userId: string | undefined) => queryOptions({
  queryKey: [...billingKey, userId],
  queryFn: api.billingTeams,
  staleTime: 0,
});

/** One list for the account, checked again while Settings is open for new requests and Stripe updates. */
export function useBilling(cloud: CloudState) {
  return useQuery({
    ...billingQuery(cloud.me?.id),
    enabled: cloud.available && cloud.teams.some((t) => t.role === "owner"),
    refetchInterval: (query) => {
      if (query.state.error) return false;
      return query.state.data?.some((t) => t.status === "checkout") ? 5_000 : 30_000;
    },
  });
}

type Review = { action: "approve" | "decline"; userId: string; seats: number };

/** Why a join request can't be approved now, by the team's plan (as its billing page says it): every other but an active one. */
const NOT_APPROVABLE: Record<Exclude<BillingTeam["status"], "active">, (team: string) => string> = {
  free: (team) => `${team} isn’t on the Team plan. Upgrade it in Manage billing first.`,
  checkout: (team) => `${team}’s checkout isn’t finished. Finish it in Manage billing first.`,
  attention: (team) => `${team}’s plan has a payment issue. Review your payment details in Manage billing first.`,
  manual: (team) => `${team}’s billing is managed separately, so its seats can’t be added here.`,
};

function Requests({ team }: { team: BillingTeam }) {
  const confirm = useConfirm();
  const client = useQueryClient();
  const review = useMutation({
    mutationFn: ({ action, userId, seats }: Review) => api.reviewTeamRequest(team.id, action, userId, seats),
    onError: (err) => showError("Couldn’t update the request", err),
    onSettled: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: billingKey }), client.invalidateQueries({ queryKey: ["team-members", team.id] })]);
    },
  });
  // Never dimmed or disabled (Mathew's call, Dec 31: "in place never disabled"): while one's answered, a click on either does
  // nothing more; the plan not active, Approve says why.
  const decline = (person: BillingTeam["requests"][number]) => !review.isPending && review.mutate({ action: "decline", userId: person.userId, seats: team.seats });
  const approve = async (person: BillingTeam["requests"][number]) => {
    if (review.isPending) return;
    if (team.status !== "active") return showError(`Couldn’t add ${person.name} to ${team.name}`, NOT_APPROVABLE[team.status](team.name));
    const yes = await confirm({
      title: `Add ${person.name} to ${team.name}?`,
      description: `This will increase your bill from ${monthlyTeamPrice(team.seats)}/mo to ${monthlyTeamPrice(team.seats + 1)}/mo.`,
      action: "Approve",
    });
    if (yes) review.mutate({ action: "approve", userId: person.userId, seats: team.seats });
  };
  if (!team.requests.length) return null;
  // A list under its name, as Members is (the user's call, Dec 20: nothing floating).
  return (
    <Setting label="Join requests" className="list-setting share-requests">
      <ul className="setting-list">
        {team.requests.map((person) => (
          <li key={person.userId} className="share-request">
            <span className="share-person">
              <Avatar name={person.name} />
              <span className="share-name">{person.name}</span>
            </span>
            <button type="button" className="button ghost" aria-busy={review.isPending || undefined} onClick={() => decline(person)}>Decline</button>
            <button type="button" className="button" aria-busy={review.isPending || undefined} onClick={() => void approve(person)}>Approve</button>
          </li>
        ))}
      </ul>
    </Setting>
  );
}

/** Owners alone. A browser visit never grants a seat or turns on sync locally. */
export function TeamBilling({ teamId, billing }: { teamId: string; billing: ReturnType<typeof useBilling> }) {
  const team = billing.data?.find((t) => t.id === teamId);
  const client = useQueryClient();
  const open = useMutation({
    mutationFn: (action: "handoff" | "portal") => api.openTeamBilling(teamId, action),
    onError: (err) => showError("Couldn’t open billing", err),
    onSettled: () => client.invalidateQueries({ queryKey: billingKey }),
  });
  if (!team || billing.isError) return (
    <Setting label="Plan" className="setting-plan" value={billing.isPending ? undefined : "Billing unavailable"}>
      {!billing.isPending && <button type="button" className="button" aria-busy={billing.isFetching || undefined} onClick={() => !billing.isFetching && void billing.refetch()}>Retry</button>}
    </Setting>
  );
  const free = team.status === "free" || team.status === "checkout";
  const freePlan = team.trialEndsAt ? "Free trial" : "Free";
  return (
    <>
      <Setting label="Plan" className="setting-plan" value={free ? freePlan : "Team"}>
        {team.status !== "manual" && (
          <button type="button" className="button" aria-busy={open.isPending} onClick={() => {
            if (!open.isPending) open.mutate(free ? "handoff" : "portal");
          }}>
            Manage billing
          </button>
        )}
      </Setting>
      <Requests team={team} />
    </>
  );
}
