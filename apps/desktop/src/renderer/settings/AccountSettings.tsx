import { useQuery } from "@tanstack/react-query";
import { Unlink } from "lucide-react";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useConnectGitHub, useGitHub } from "../ConnectGitHub";
import { MoreMenu } from "../RightClickMenu";
import { showError } from "../ui/ErrorPopups";
import { showGettingStarted } from "../gettingStarted";
import { accountQuery, linkedQuery, queryClient } from "../queries";
import { Setting } from "./ProjectSettings";
import "./Settings.css";

const DISCONNECT = {
  title: "Disconnect GitHub?",
  description: "We'll unlink Void from your GitHub account. You can always reconnect your account later.",
  action: "Disconnect",
  danger: true,
};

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
      // The GitHub CLI too, if Void signed it in.
      await queryClient.refetchQueries({ queryKey: accountQuery.queryKey });
    });
  const login = linked ?? cli?.login;
  const shown = login ? `@${login}` : "Connected";
  return (
    <>
      <Setting label="Email">
        {/* Its row from the first frame, the email once it's read: nothing under it moves as it comes. */}
        <span className="setting-value">{setup ? (setup.email ?? "Signed in") : ""}</span>
        <button type="button" className="button" disabled={!setup} onClick={signOut}>Sign out</button>
      </Setting>
      <Setting label="GitHub">
        {/* Its row from the first frame, what it is once both are read: it never says one thing, then another. */}
        <span className="setting-value">{known && (connected ? shown : "Not connected")}</span>
        {known && (connected ? (
          <MoreMenu className="icon-button small" entries={[{ label: "Disconnect GitHub", icon: <Unlink size={14} />, run: disconnect, danger: true }]} />
        ) : <button type="button" className="button" onClick={() => void connect()}>Connect</button>)}
      </Setting>
    </>
  );
}
