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
  const approve = async (person: BillingTeam["requests"][number]) => {
    const yes = await confirm({
      title: `Add ${person.name} to ${team.name}?`,
      description: `This will increase your bill from ${monthlyTeamPrice(team.seats)} to ${monthlyTeamPrice(team.seats + 1)}/mo.`,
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
            <button type="button" className="button ghost" disabled={review.isPending} onClick={() => review.mutate({ action: "decline", userId: person.userId, seats: team.seats })}>Decline</button>
            <button type="button" className="button" disabled={review.isPending || team.status !== "active"} onClick={() => void approve(person)}>Approve</button>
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
    <Setting label="Plan" className="setting-plan">
      {!billing.isPending && (
        <>
          <span className="setting-value">Billing unavailable</span>
          <button type="button" className="button" onClick={() => void billing.refetch()} disabled={billing.isFetching}>Retry</button>
        </>
      )}
    </Setting>
  );
  const free = team.status === "free" || team.status === "checkout";
  const freePlan = team.trialEndsAt ? "Free trial" : "Free";
  return (
    <>
      <Setting label="Plan" className="setting-plan">
        <span className="setting-value">{free ? freePlan : "Team"}</span>
        {team.status !== "manual" && (
          <button type="button" className="button" disabled={open.isPending} onClick={() => open.mutate(free ? "handoff" : "portal")}>
            Manage billing
          </button>
        )}
      </Setting>
      <Requests team={team} />
    </>
  );
}
