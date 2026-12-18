import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CloudState, Team } from "../../shared/types";
import { api } from "../api";
import { useConfirm, type Confirmation } from "../ConfirmDialog";
import { NameInput, useOwnEscape } from "../NameInput";
import { showError } from "../ui/ErrorPopups";
import { Avatar } from "../ui/Avatar";
import { CopyField } from "../ui/CopyField";
import { stateKey } from "../queries";
import { Setting } from "./ProjectSettings";
import "./Settings.css";

// Settings is only ever open signed in: no teams means Void's servers weren't reached (offline, or the checks' stand-in).
const unavailable = <p className="setting empty">Teams aren’t available right now</p>;

/**
 * Settings › Team: every team the account's in, as the team switcher lists them, a little apart; each team's owners rename it
 * (Edit), make a new invite link, take others out and (but the account's only team) delete it, and the others can leave it.
 * Under each team's members, Add a member, which shows its invite link lit (`show`: as Settings shows what a link points at).
 * Last, Create a new team.
 */
export function TeamsSettings({ cloud, show }: { cloud: CloudState; show: (el: HTMLElement) => void }) {
  if (!cloud.available || cloud.teams.length === 0) return unavailable;
  // The team's invite link: the field in its settings, the button's.
  const showInvite = (button: HTMLElement) => {
    const link = button.closest(".team-settings")?.querySelector<HTMLElement>(".copy-field > .input");
    if (link) show(link);
  };
  return (
    <>
      {cloud.teams.map((team) => (
        <div key={team.id} className="team-settings" data-team={team.id}>
          <TeamSettings team={team} me={cloud.me?.id} deletable={cloud.teams.length > 1} />
          <div className="share-add">
            <button type="button" className="button" onClick={(e) => showInvite(e.currentTarget)}>Add a member</button>
          </div>
        </div>
      ))}
      <CreateTeam />
    </>
  );
}

/** Invite people…'s: the team picked in the sidebar's settings, as Settings › Team has them. */
export function ShareSettings({ cloud }: { cloud: CloudState }) {
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  if (!cloud.available || !team) return unavailable;
  return <TeamSettings key={team.id} team={team} me={cloud.me?.id} deletable={false} />;
}

/** A team's members, and its invite link: read as the teams are known (TeamsSettings), so its rows are there as it opens. */
export const teamMembersQuery = (teamId: string) => queryOptions({ queryKey: ["team-members", teamId], queryFn: () => api.teamMembers(teamId) });
export const inviteLinkQuery = (teamId: string) => queryOptions({ queryKey: ["invite-link", teamId], queryFn: () => api.inviteLink(teamId), staleTime: Infinity });

/** Every team's members and invite link (one each, made once), read as the teams are known: their settings open whole. */
export function useTeamsRead(cloud: CloudState) {
  const client = useQueryClient();
  const ids = cloud.available ? cloud.teams.map((t) => t.id).join(" ") : "";
  useEffect(() => {
    for (const id of ids.split(" ").filter(Boolean)) {
      void client.prefetchQuery(teamMembersQuery(id));
      void client.prefetchQuery(inviteLinkQuery(id));
    }
  }, [client, ids]);
}

function TeamSettings({ team, me, deletable }: { team: Team; me: string | undefined; deletable: boolean }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const owner = team.role === "owner";
  const link = useQuery(inviteLinkQuery(team.id)).data;
  const members = useQuery(teamMembersQuery(team.id)).data ?? [];
  const attempt = (failed: string, action: () => Promise<unknown>) => void action().catch((err: unknown) => showError(failed, err));
  const asked = (question: Confirmation, failed: string, action: () => Promise<unknown>) => void confirm(question).then((yes) => yes && attempt(failed, action));
  const reset = () =>
    asked({ title: "Reset the invite link?", description: "The current link stops working.", action: "Reset link" }, "Couldn’t reset the link", async () =>
      client.setQueryData(["invite-link", team.id], await api.resetInvite(team.id)),
    );
  const remove = (userId: string, name: string) =>
    asked({ title: `Remove ${name}?`, description: `${name} won’t see ${team.name}’s shared sessions any more.`, action: "Remove", danger: true }, `Couldn’t remove ${name}`, async () => {
      await api.removeMember(team.id, userId);
      await client.invalidateQueries({ queryKey: ["team-members", team.id] });
    });
  const deleteTeam = () =>
    asked({ title: `Delete ${team.name}?`, description: "Deletes everything in it, for everyone. Can’t be undone.", action: "Delete", danger: true, typed: team.name }, `Couldn’t delete ${team.name}`, async () => {
      await api.deleteTeam(team.id);
      await client.invalidateQueries({ queryKey: stateKey });
    });
  const leave = () =>
    asked({ title: `Leave ${team.name}?`, description: "You won’t see its shared sessions, until someone invites you again.", action: "Leave", danger: true }, `Couldn’t leave ${team.name}`, async () => {
      await api.leaveTeam(team.id);
      await client.invalidateQueries({ queryKey: stateKey });
    });
  return (
    <>
      {owner ? (
        // Keyed to show a name changed elsewhere.
        <TeamName key={team.name} team={team}>
          {deletable && <button type="button" className="button" onClick={deleteTeam}>Delete</button>}
        </TeamName>
      ) : (
        <Setting label="Name">
          <span className="setting-value">{team.name}</span>
          <button type="button" className="button" onClick={leave}>Leave</button>
        </Setting>
      )}
      <Setting label="Invite link">
        <CopyField value={link} label="Invite link" />
        {owner && (
          <button type="button" className="button ghost" disabled={!link} onClick={reset}>
            <RotateCcw size={14} />
            Reset link
          </button>
        )}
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
    </>
  );
}

/**
 * A team's name, for its owners: its words, and Edit, which has it typed over in place (renaming's rare, so not till then):
 * Enter or clicking away saves it, shown as saved at once; Escape, emptied or the same, it's as it was. `children`, after it
 * (Delete).
 */
function TeamName({ team, children }: { team: Team; children?: ReactNode }) {
  const [editing, setEditing] = useState(false);
  // What it was renamed to, till the team's name is that (this is keyed to it) or renaming it failed.
  const [saved, setSaved] = useState<string | null>(null);
  const name = saved ?? team.name;
  const done = (next: string | null) => {
    setEditing(false);
    if (!next) return;
    setSaved(next);
    void api.renameTeam(team.id, next).catch((err: unknown) => {
      setSaved(null);
      showError("Couldn’t rename the team", err);
    });
  };
  return (
    <Setting label="Name">
      {editing ? (
        <NameInput className="setting-rename" label="Team name" value={name} onDone={done} />
      ) : (
        <>
          <span className="setting-value">{name}</span>
          <button type="button" className="button ghost" onClick={() => setEditing(true)}>
            <Pencil size={14} />
            Edit
          </button>
        </>
      )}
      {children}
    </Setting>
  );
}

/**
 * Create a new team: New team, which becomes a field for its name and Create team beside it. Enter or Create team makes it,
 * its maker its owner, and it's the team picked; with nothing typed, nothing's made and New team's back, as on Escape or a
 * click away. A click away with a name typed leaves it as it is.
 */
function CreateTeam() {
  const client = useQueryClient();
  const [naming, setNaming] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useOwnEscape(field);
  const create = () => {
    const name = field.current?.value.replace(/\s+/g, " ").trim();
    setNaming(false);
    if (!name) return;
    void (async () => {
      await api.createTeam(name);
      await client.invalidateQueries({ queryKey: stateKey });
    })().catch((err: unknown) => showError("Couldn’t make the team", err));
  };
  return (
    <div className="share-new">
      {naming ? (
        <form
          className="share-new-form"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && !field.current?.value.trim() && setNaming(false)}
        >
          <input ref={field} className="input" aria-label="Team name" placeholder="Team name" autoFocus onKeyDown={(e) => e.key === "Escape" && setNaming(false)} />
          <button type="submit" className="button primary">Create team</button>
        </form>
      ) : (
        <button type="button" className="button" onClick={() => setNaming(true)}>New team</button>
      )}
    </div>
  );
}
