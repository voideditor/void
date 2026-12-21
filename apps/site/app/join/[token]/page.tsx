"use client";

import type { User } from "@supabase/supabase-js";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { DownloadButton } from "../../downloads";
import { accountKey, useAccount, useUpdateAccount, type Account } from "../../site-account";
import SignIn, { said } from "../sign-in";
import styles from "../join.module.css";

type Stage =
  | { name: "loading" | "invalid" | "unavailable" | "failed" }
  | { name: "sign in"; team: string }
  | { name: "ready" | "joining"; team: string; user: User }
  | { name: "pending" }
  | { name: "joined"; team: string; email?: string };

export default function Join() {
  const { token } = useParams<{ token: string }>();
  const account = useAccount();
  if (!account) return <main className={styles.page}><p className={styles.text} role="status">Loading invite…</p></main>;
  return <Invitation key={token + accountKey(account)} token={token} account={account} />;
}

function Invitation({ token, account }: { token: string; account: Account }) {
  const updateAccount = useUpdateAccount();
  const started = useRef(false);
  const [stage, setStage] = useState<Stage>({ name: "loading" });
  const [error, setError] = useState<string | null>(null);

  // The invite supplies only a team name. The account comes from the visitor's
  // browser. Neither opening the link nor completing OAuth accepts an invite.
  async function load() {
    setStage({ name: "loading" });
    setError(null);
    try {
      const invite = await supabase().rpc("invite_team_name", { token });
      if (invite.error) return setStage({ name: "unavailable" });
      const team = invite.data;
      if (typeof team !== "string" || !team) return setStage({ name: "invalid" });
      if (account.user && !account.error) return setStage({ name: "ready", team, user: account.user });
      setError(account.error ?? null);
      setStage({ name: "sign in", team });
    } catch {
      setStage({ name: "unavailable" });
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, []);

  async function join() {
    if (stage.name !== "ready") return;
    setStage({ ...stage, name: "joining" });
    setError(null);
    try {
      // A different account may have signed in on another tab. Show it first
      // and bind the mutation to the session that matched the confirmation.
      const client = supabase();
      const { data: { session } } = await client.auth.getSession();
      if (!session || session.user.id !== stage.user.id || session.user.email !== stage.user.email) {
        updateAccount({ user: session?.user ?? null });
        return;
      }
      const { data, error } = await client.rpc("accept_invite", { token })
        .setHeader("Authorization", "Bearer " + session.access_token);
      if (error) throw error;
      if (Array.isArray(data) && data.length === 0) return setStage({ name: "pending" });
      const team = data?.[0]?.org_name;
      if (!team) throw new Error("That invite link didn’t join a team.");
      setStage({ name: "joined", team, email: session.user.email });
    } catch (err) {
      setError(said(err));
      setStage({ name: "failed" });
    }
  }

  async function signOut() {
    const { error } = await supabase().auth.signOut({ scope: "local" });
    if (error) setError(said(error));
  }

  const problem = error && <p role="alert" className={styles.error}>{error}</p>;
  let body;
  switch (stage.name) {
    case "loading":
      body = <p className={styles.text} role="status">Loading invite…</p>;
      break;
    case "invalid":
      body = (
        <>
          <h1 className={styles.title}>Invite link unavailable</h1>
          <p className={styles.text}>This link is invalid or has been reset. Ask for a new invite link.</p>
        </>
      );
      break;
    case "sign in":
      body = (
        <SignIn
          title={<>Join <bdi>{stage.team}</bdi></>}
          detail="Sign in with your Void account."
          initialError={error}
        />
      );
      break;
    case "ready":
    case "joining":
      body = (
        <>
          <h1 className={styles.title}>Join a new team</h1>
          <p className={styles.text}>
            You’re joining <strong><bdi>{stage.team}</bdi></strong> with your{" "}
            {stage.user.email ? <strong><bdi>{stage.user.email}</bdi></strong> : "current Void"} account.
          </p>
          {/* Joining is the yes to sharing with the team (the user's call, Dec 21): said here, in the app's Share dialog's words.
              Only a team that shares has a link that shows it (supabase/migrations' team_sharing). */}
          <p className={styles.text}>
            Void will securely store your sessions, memories and skills so everyone in <bdi>{stage.team}</bdi> can see them.
          </p>
          <button className={`button primary ${styles.action}`} disabled={stage.name === "joining"} onClick={join}>
            {stage.name === "joining" ? "Joining…" : "Join team"}
          </button>
          <div className={styles.links}>
            <button className={styles.link} disabled={stage.name === "joining"} onClick={signOut}>
              Use another account
            </button>
          </div>
          {problem}
        </>
      );
      break;
    case "pending":
      body = (
        <>
          <h1 className={styles.title}>Request sent</h1>
          <p className={styles.text}>
            You’ve requested a seat on this team. Once the team’s billing owner approves your request, the team will appear in the Void desktop app.
          </p>
          <DownloadButton className="button primary" />
          <div className={styles.links}>
            <button className={styles.link} onClick={signOut}>Use another account</button>
          </div>
          {problem}
        </>
      );
      break;
    case "joined":
      body = (
        <>
          <h1 className={styles.title}>You joined <bdi>{stage.team}</bdi></h1>
          <p className={styles.text}>
            Open Void{stage.email && <> signed in as <strong>{stage.email}</strong></>} to see its tasks.
          </p>
          <DownloadButton className="button primary" />
          <div className={styles.links}>
            <span>Not you? <button className={styles.link} onClick={signOut}>Sign out</button></span>
          </div>
          {problem}
        </>
      );
      break;
    case "unavailable":
    case "failed":
      body = (
        <>
          <h1 className={styles.title}>{stage.name === "unavailable" ? "Couldn’t load the invite" : "Couldn’t join the team"}</h1>
          {problem}
          <button className={`button ${styles.action}`} onClick={load}>Try again</button>
        </>
      );
      break;
  }

  const confirming = stage.name === "ready" || stage.name === "joining";
  return (
    <main className={styles.page}>
      <div className={confirming ? styles.confirmation : styles.column}>{body}</div>
    </main>
  );
}
