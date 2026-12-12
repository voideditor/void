import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CloudState, Team } from "../../shared/types";
import { api } from "../api";
import { useConfirm, type Confirmation } from "../ConfirmDialog";
import { NameInput } from "../NameInput";
import { showError } from "../ui/ErrorPopups";
import { Avatar } from "../ui/Avatar";
import { CopyField } from "../ui/CopyField";
import { stateKey } from "../queries";
import { NameSetting, Setting } from "./ProjectSettings";
import "./Settings.css";

/** Settings › Team: the team picked in the sidebar; its owners rename it, make a new invite link and take others out. */
export function ShareSettings({ cloud }: { cloud: CloudState }) {
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  // Settings is only ever open signed in: no teams means Void's servers weren't reached (offline, or the checks' stand-in).
  if (!cloud.available || !team) return <p className="setting empty">Teams aren’t available right now</p>;
  return <TeamSettings key={team.id} team={team} me={cloud.me?.id} />;
}

function TeamSettings({ team, me }: { team: Team; me: string | undefined }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const owner = team.role === "owner";
  const link = useQuery({ queryKey: ["invite-link", team.id], queryFn: () => api.inviteLink(team.id), staleTime: Infinity }).data;
  const members = useQuery({ queryKey: ["team-members", team.id], queryFn: () => api.teamMembers(team.id) }).data ?? [];
  const attempt = (failed: string, action: () => Promise<unknown>) => void action().catch((err: unknown) => showError(failed, err));
  const asked = (question: Confirmation, failed: string, action: () => Promise<unknown>) => void confirm(question).then((yes) => yes && attempt(failed, action));
  const reset = () =>
    asked({ title: "Make a new invite link?", description: "The current link will stop working.", action: "New link" }, "Couldn’t make a new link", async () =>
      client.setQueryData(["invite-link", team.id], await api.resetInvite(team.id)),
    );
  const remove = (userId: string, name: string) =>
    asked({ title: `Remove ${name}?`, description: `${name} won’t see ${team.name}’s shared tasks any more.`, action: "Remove", danger: true }, `Couldn’t remove ${name}`, async () => {
      await api.removeMember(team.id, userId);
      await client.invalidateQueries({ queryKey: ["team-members", team.id] });
    });
  const leave = () =>
    asked({ title: `Leave ${team.name}?`, description: "You won’t see its shared tasks, until someone invites you again.", action: "Leave", danger: true }, `Couldn’t leave ${team.name}`, async () => {
      await api.leaveTeam(team.id);
      await client.invalidateQueries({ queryKey: stateKey });
    });
  return (
    <>
      {owner ? (
        <NameSetting key={team.name} name={team.name} onRename={(name) => attempt("Couldn’t rename the team", () => api.renameTeam(team.id, name))} />
      ) : (
        <Setting label="Name">
          <span className="setting-value">{team.name}</span>
          <button type="button" className="button" onClick={leave}>Leave</button>
        </Setting>
      )}
      <Setting label="Invite link">
        <CopyField value={link} label="Invite link" />
        {owner && <button type="button" className="button ghost" disabled={!link} onClick={reset}>New link</button>}
      </Setting>
      {members.map((member, i) => (
        <Setting key={member.userId} label={i === 0 ? "Members" : ""} className="share-member">
          <span className="setting-value share-person">
            <Avatar name={member.name} />
            <span className="share-name">{member.name}</span>
            {member.githubLogin && <span className="share-detail">{member.githubLogin}</span>}
            {member.role === "owner" && <span className="share-detail">Owner</span>}
          </span>
          {owner && member.userId !== me && <button type="button" className="button" onClick={() => remove(member.userId, member.name)}>Remove</button>}
        </Setting>
      ))}
      <CreateTeam />
    </>
  );
}

/** Create a team: its name typed in place of the button; made, it's the team picked, its maker its owner. */
function CreateTeam() {
  const client = useQueryClient();
  const [naming, setNaming] = useState(false);
  const create = (name: string | null) => {
    setNaming(false);
    if (!name) return;
    void (async () => {
      await api.createTeam(name);
      await client.invalidateQueries({ queryKey: stateKey });
    })().catch((err: unknown) => showError("Couldn’t make the team", err));
  };
  return (
    <Setting label="" className="share-new">
      {naming ? (
        <NameInput className="share-new-name" label="New team’s name" placeholder="New team’s name" value="" onDone={create} />
      ) : (
        <button type="button" className="button ghost" onClick={() => setNaming(true)}>Create a team</button>
      )}
    </Setting>
  );
}
