import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useConnectGitHub, useGitHub } from "../ConnectGitHub";
import { showError } from "../ui/ErrorPopups";
import { showGettingStarted } from "../gettingStarted";
import { accountQuery, linkedQuery, queryClient } from "../queries";
import { Setting } from "./ProjectSettings";
import "./Settings.css";

const DISCONNECT = {
  title: "Disconnect GitHub?",
  description: "Void signs out the GitHub CLI it signed in, and unlinks your GitHub account.",
  action: "Disconnect",
  danger: true,
};

/**
 * Settings › Account: the Void account; GitHub (the GitHub CLI here, all that asks for GitHub here needs). `me`: the account's name,
 * as the team sees it (null, Void's servers not reached: its email's first part, as the cloud's own stand-in is).
 */
export function AccountSettings({ me }: { me: string | null }) {
  const confirm = useConfirm();
  const connect = useConnectGitHub();
  const { cli, connected, known } = useGitHub();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup }).data;
  const name = me ?? setup?.email?.split("@")[0];
  const signOut = () =>
    void confirm({ title: "Sign out of Void?", description: name ? `See you again soon, ${name}.` : "See you again soon.", action: "Sign out" }).then((yes) => {
      if (yes) api.signOut().then(showGettingStarted, (err: unknown) => showError("Couldn’t sign out", err));
    });
  const disconnect = () =>
    void confirm(DISCONNECT).then(async (yes) => {
      if (!yes) return;
      await api.disconnectGitHub().then(
        () => queryClient.setQueryData(linkedQuery.queryKey, null),
        (err: unknown) => showError("Couldn’t disconnect GitHub", err),
      );
      // The GitHub CLI, signed out.
      await queryClient.refetchQueries({ queryKey: accountQuery.queryKey });
    });
  const shown = cli?.login ? `@${cli.login}` : "Connected";
  return (
    <>
      <Setting label="Email">
        {/* Its row from the first frame, the email once it's read: nothing under it moves as it comes. */}
        <span className="setting-value">{setup ? (setup.email ?? "Signed in") : ""}</span>
        <button type="button" className="button" disabled={!setup} onClick={signOut}>Sign out</button>
      </Setting>
      <Setting label="GitHub">
        {/* Its row from the first frame, what it is once the GitHub CLI's read: it never says one thing, then another. */}
        <span className="setting-value">{known && (connected ? shown : "Not connected")}</span>
        {known && !connected && <button type="button" className="button" onClick={() => void connect()}>Connect</button>}
        {/* Disconnect, for the GitHub CLI Void signed in; one signed in before Void, Void leaves be. */}
        {connected && cli?.ours && <button type="button" className="button" onClick={disconnect}>Disconnect</button>}
      </Setting>
    </>
  );
}
