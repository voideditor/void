"use client";

import type { User } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import type { BillingTeam } from "../../lib/server/billing-store";
import { supabase } from "../../lib/supabase";
import { monthlyTeamPrice } from "../../lib/team-price";
import SignIn, { said } from "../join/sign-in";
import { accountKey, rememberPage, useAccount, type Account } from "../site-account";
import styles from "../join/join.module.css";
import billing from "./billing.module.css";

type Action =
  | { action: "redeem"; code: string }
  | { action: "list"; teamId?: string }
  | { action: "checkout" | "portal"; teamId: string };

async function request<T>(body: Action, user?: User): Promise<T> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (user) {
    // A sign-in in another tab must never submit a choice as a different owner.
    const { data: { session } } = await supabase().auth.getSession();
    if (!session || session.user.id !== user.id) throw new Error("Your session changed. Reload this page to sign in again.");
    headers.set("Authorization", "Bearer " + session.access_token);
  }
  const response = await fetch("/api/billing", {
    method: "POST", headers, body: JSON.stringify(body), redirect: "error",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Couldn’t reach billing. Try again.");
  return result;
}

function FreeSync({ trialEndsAt, freeMessagesLeft }: BillingTeam) {
  if (trialEndsAt) {
    const deadline = new Date(trialEndsAt).toLocaleString("en-US", {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });
    return (
      <p className={styles.text}>
        Unlimited sync until <time dateTime={trialEndsAt}>{deadline}</time>. You won’t be charged automatically.
      </p>
    );
  }
  if (freeMessagesLeft == null) return null;
  return (
    <p className={styles.text}>
      {freeMessagesLeft === 0 ? "Free message limit reached. Upgrade to resume syncing."
        : `${freeMessagesLeft} free ${freeMessagesLeft === 1 ? "message" : "messages"} left across all tasks.`}
    </p>
  );
}

function Plan({ team, busy, onOpen }: {
  team: BillingTeam;
  busy: boolean;
  onOpen: (action: "portal" | "checkout") => void;
}) {
  const { seats, status } = team;
  const price = "$" + monthlyTeamPrice(seats).toLocaleString("en-US") + "/mo";
  const portal = status === "active" || status === "attention";
  const free = status === "free" || status === "checkout";
  if (free && seats === 1) return (
    <div className={billing.plan} aria-live="polite">
      <p className={styles.text}><strong>Individual</strong> · 1 seat · {price}</p>
      <p className={styles.text}>Your first seat is free. Invite a teammate in Void to start working together.</p>
      <a className="button" href="void-desktop://billing">Open Void</a>
    </div>
  );
  const label = {
    free: (team.trialEndsAt ? "Upgrade now · " : "Upgrade to Team · ") + price,
    checkout: "Continue checkout · " + price,
    active: "Manage billing",
    attention: "Review payment details",
    manual: null,
  }[status];

  return (
    <div className={billing.plan} aria-live="polite">
      <p className={styles.text}>
        {status === "manual" ? "Billing is managed separately." : (
          <>
            <strong>{portal ? "Team" : team.trialEndsAt ? "Free trial" : "Free"}</strong> · {seats} {seats === 1 ? "seat" : "seats"}
            {portal && " · " + price}
          </>
        )}
      </p>
      {status !== "manual" && seats > 1 && <p className={styles.text}>First seat free, then $20 per additional seat per month.</p>}
      {free && <FreeSync {...team} />}
      {status === "attention" && (
        <p className={styles.text}>To restore your Team plan, review the payment details in Stripe.</p>
      )}
      {label && (
        <button className={`button primary ${styles.action}`} disabled={busy} onClick={() => onOpen(portal ? "portal" : "checkout")}>
          {label}
        </button>
      )}
      {seats >= 100 && status !== "manual" && (
        <div className={styles.links}>
          <a className={styles.link} href="/enterprise#contact">Contact sales about Enterprise</a>
        </div>
      )}
    </div>
  );
}

type View =
  | { kind: "failed" }
  | { kind: "signin" }
  | { kind: "plans"; teams: BillingTeam[]; user?: User };

export default function Billing() {
  const account = useAccount();
  if (!account) return <p className={styles.text} role="status">Loading billing…</p>;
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
        setView({ kind: "signin" });
        return;
      }
      const { teams } = await request<{ teams: BillingTeam[] }>({ action: "list" }, user);
      setView({ kind: "plans", teams, user });
    } catch (err) {
      setError(said(err));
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
        throw new Error("Couldn’t open Stripe. Try again.");
      window.location.assign(destination.href);
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }

  if (!view) return <p className={styles.text} role="status">Loading billing…</p>;
  if (view.kind === "signin") return (
    <SignIn title="Team billing" desktopHref="void-desktop://billing" initialError={account.error} />
  );
  const teams = view.kind === "plans" ? view.teams : [];
  const team = teams.find(item => item.id === selected) ?? teams[0];
  const user = view.kind === "plans" ? view.user : undefined;
  return (
    <>
      <h1 className={styles.title}>Team billing</h1>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {view.kind === "failed" ? (
        <>
          <a className="button primary" href="void-desktop://billing">Open Void</a>
          <div className={styles.links}>
            {account.user ? (
              <button className={styles.link} onClick={load}>Try again</button>
            ) : (
              <a className={styles.link} href="/login" onClick={rememberPage}>Log in</a>
            )}
          </div>
        </>
      ) : team ? (
        <>
          {teams.length > 1 ? (
            <select className={styles.input} aria-label="Team" value={team.id} disabled={busy}
              onChange={event => { setSelected(event.target.value); setError(null); }}>
              {teams.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          ) : <h2 className={billing.name}><bdi>{team.name}</bdi></h2>}
          <Plan team={team} busy={busy} onOpen={action => open(team.id, action, user)} />
        </>
      ) : <p className={styles.text}>You don’t own any teams. Only team owners can manage billing.</p>}
    </>
  );
}
