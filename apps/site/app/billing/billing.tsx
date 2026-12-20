"use client";

import type { User } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import type { BillingTeam } from "../../lib/server/billing-store";
import { monthlyTeamPrice } from "../../lib/team-price";
import { accountKey, useAccount, type Account } from "../site-account";
import Plans from "../pricing/plans";
import TeamPlan from "../pricing/team-plan";
import pricing from "../pricing/pricing.module.css";
import { BillingPrompt, OpenVoid } from "./open-void";
import styles from "./billing.module.css";

type Action =
  | { action: "redeem"; code: string }
  | { action: "list"; teamId?: string }
  | { action: "checkout" | "portal"; teamId: string };

// Only show messages written for the customer, never browser or SDK errors.
class BillingNotice extends Error {}

function billingMessage(error: unknown) {
  return error instanceof BillingNotice ? error.message : "Sorry, there was a problem.";
}

async function request<T>(body: Action, user?: User): Promise<T> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (user) {
    // A sign-in in another tab must never submit a choice as a different owner.
    const { supabase } = await import("../../lib/supabase");
    const { data: { session } } = await supabase().auth.getSession();
    if (!session || session.user.id !== user.id) throw new BillingNotice("Your session changed. Reopen billing from Void.");
    headers.set("Authorization", "Bearer " + session.access_token);
  }
  const response = await fetch("/api/billing", {
    method: "POST", headers, body: JSON.stringify(body), redirect: "error",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new BillingNotice(result?.error || "Couldn’t reach billing.");
  return result;
}

const monthlyPrice = (seats: number) => "$" + monthlyTeamPrice(seats).toLocaleString("en-US") + "/mo";

function TeamOffer({ team, busy, error, onOpen }: {
  team: BillingTeam;
  busy: boolean;
  error: string | null;
  onOpen: (action: "portal" | "checkout") => void;
}) {
  const { seats, status } = team;
  const portal = status === "active" || status === "attention";
  const solo = !portal && status !== "manual" && seats === 1;
  const badge = {
    free: undefined,
    checkout: "Checkout pending",
    active: "Current plan",
    attention: "Payment issue",
    manual: "Current plan",
  }[status];
  const label = {
    free: "Upgrade now",
    checkout: "Continue checkout",
    active: "Manage billing",
    attention: "Review payment details",
    manual: null,
  }[status];

  let note;
  if (status === "manual") note = "Billing is managed separately.";
  else if (solo) note = "Invite a teammate in Void to upgrade.";
  else if (status === "attention") note = "Review your payment details in Stripe to restore your Team plan.";

  return (
    <TeamPlan badge={badge} managed={status === "manual"}>
      <div className={styles.actions} aria-live="polite">
        {portal && <p>{monthlyPrice(seats)} total</p>}
        {note && <p>{note}</p>}
        {error && <p role="alert">{error}</p>}
        {solo ? <OpenVoid className={pricing.action} /> : label && (
          <button className={`button primary ${pricing.action}`} disabled={busy} onClick={() => onOpen(portal ? "portal" : "checkout")}>
            {label}
          </button>
        )}
      </div>
    </TeamPlan>
  );
}

function Loading() {
  return <main className={styles.loading}><p role="status">Loading billing…</p></main>;
}

type View =
  | { kind: "failed" }
  | { kind: "open" }
  | { kind: "plans"; teams: BillingTeam[]; user?: User };

export default function Billing() {
  const account = useAccount();
  if (!account) return <Loading />;
  return <AccountBilling key={accountKey(account)} account={account} />;
}

function AccountBilling({ account }: { account: Account }) {
  const started = useRef(false);
  const [view, setView] = useState<View>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const { hash, search, pathname } = window.location;
      const teamId = new URLSearchParams(search).get("team");
      if (hash.startsWith("#handoff=") || teamId) {
        // Remove the single-use credential before doing any asynchronous work. Reloads
        // use the team id and the scoped cookie, never the browser's Void account.
        window.history.replaceState(window.history.state, "", pathname);
        const { teams } = await request<{ teams: BillingTeam[] }>(hash.startsWith("#handoff=")
          ? { action: "redeem", code: hash.slice("#handoff=".length) }
          : { action: "list", teamId: teamId! });
        window.history.replaceState(window.history.state, "", pathname + "?team=" + teams[0].id);
        setView({ kind: "plans", teams });
        return;
      }

      const { user } = account;
      if (!user) {
        setView({ kind: "open" });
        return;
      }
      const { teams } = await request<{ teams: BillingTeam[] }>({ action: "list" }, user);
      setView({ kind: "plans", teams, user });
    } catch (err) {
      setError(billingMessage(err));
      setView({ kind: "failed" });
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, []);

  async function open(teamId: string, action: "portal" | "checkout", user?: User) {
    setBusy(true);
    setError(null);
    try {
      const { url } = await request<{ url: string }>({ action, teamId }, user);
      const destination = new URL(url);
      const origin = action === "portal" ? "https://billing.stripe.com" : "https://checkout.stripe.com";
      if (destination.protocol !== "https:" || destination.origin !== origin || destination.username || destination.password)
        throw new BillingNotice("Couldn’t open Stripe.");
      window.location.assign(destination.href);
    } catch (err) {
      setError(billingMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!view) return <Loading />;
  if (view.kind === "open") return <BillingPrompt message="Open Void to manage your team's billing." />;
  if (view.kind === "failed") return (
    <BillingPrompt message={<span role="alert">{error}</span>}>
      {account.user && <button className={styles.link} onClick={load}>Try again</button>}
    </BillingPrompt>
  );

  const { teams, user } = view;
  const team = teams.find(item => item.id === selected) ?? teams[0];
  if (!team) return <BillingPrompt message="You don’t own any teams. Only team owners can manage billing." />;

  return (
    <Plans
      title="Team billing"
      lead={teams.length > 1 ? (
        <select className={styles.teams} aria-label="Team" value={team.id} disabled={busy}
          onChange={event => { setSelected(event.target.value); setError(null); }}>
          {teams.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
      ) : <bdi className={styles.name}>{team.name}</bdi>}
    >
      <TeamOffer team={team} busy={busy} error={error} onOpen={action => open(team.id, action, user)} />
    </Plans>
  );
}
