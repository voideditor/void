import { useQuery } from "@tanstack/react-query";
import { Unlink } from "lucide-react";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useConnectGitHub, useGitHub } from "../ConnectGitHub";
import { showError } from "../ui/ErrorPopups";
import { showGettingStarted } from "../gettingStarted";
import { accountQuery, linkedQuery, queryClient, stateKey } from "../queries";
import { runningSessions } from "../../shared/sessionState";
import type { AppState } from "../../shared/types";
import { IconAction, Setting } from "./ProjectSettings";
import "./Settings.css";

const DISCONNECT = {
  title: "Disconnect GitHub?",
  description: "We'll unlink Void from your GitHub account. You can always reconnect your account later.",
  action: "Disconnect",
  danger: true,
};

/** Sign out's question: them seen off by name, then what it stops, if any session's running (main/stopSessions.ts). */
function farewell(name: string | undefined): string {
  const state = queryClient.getQueryData<AppState>(stateKey);
  const running = state ? runningSessions(state) : 0;
  const bye = name ? `See you again soon, ${name}.` : "See you again soon.";
  return running > 0 ? `${bye} Note that this will stop your ${running} running ${running === 1 ? "session" : "sessions"}.` : bye;
}

/**
 * Settings › Account: the Void account; GitHub (the GitHub CLI here and the account linked, as one). `me`: the account's name,
 * as the team sees it (null, Void's servers not reached: its email's first part, as the cloud's own stand-in is).
 */
export function AccountSettings({ me }: { me: string | null }) {
  const confirm = useConfirm();
  const connect = useConnectGitHub();
  const { cli, linked, connected, known } = useGitHub();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup }).data;
  const name = me ?? setup?.email?.split("@")[0];
  const signOut = () =>
    void confirm({ title: "Sign out of Void?", description: farewell(name), action: "Sign out" }).then((yes) => {
      if (yes) api.signOut().then(showGettingStarted, (err: unknown) => showError("Couldn’t sign out", err));
    });
  const disconnect = () =>
    void confirm(DISCONNECT).then(async (yes) => {
      if (!yes) return;
      await api.disconnectGitHub().then(
        () => queryClient.setQueryData(linkedQuery.queryKey, null),
        (err: unknown) => showError("Couldn’t disconnect GitHub", err),
      );
      // The GitHub CLI too, if Void signed it in.
      await queryClient.refetchQueries({ queryKey: accountQuery.queryKey });
    });
  const login = linked ?? cli?.login;
  const shown = login ? `@${login}` : "Connected";
  const github = connected ? shown : "Not connected";
  return (
    <>
      {/* Its row from the first frame, the email (its value, by its name) once it's read: nothing under it moves as it comes. */}
      <Setting label="Email" value={setup ? (setup.email ?? "Signed in") : ""}>
        <button type="button" className="button" aria-busy={!setup || undefined} onClick={() => setup && signOut()}>Sign out</button>
      </Setting>
      {/* Its row from the first frame, what it is once both are read: it never says one thing, then another. */}
      <Setting label="GitHub" value={known ? github : ""}>
        {known && (connected ? (
          <IconAction label="Disconnect GitHub" onClick={disconnect}><Unlink size={14} /></IconAction>
        ) : <button type="button" className="button" onClick={() => void connect()}>Connect</button>)}
      </Setting>
    </>
  );
}
