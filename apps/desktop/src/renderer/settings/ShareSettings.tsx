import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, LockOpen, Plus, UserMinus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CloudState, Project, Team } from "../../shared/types";
import { api } from "../api";
import { useConfirm, type Confirmation } from "../ConfirmDialog";
import { useOwnEscape } from "../NameInput";
import { showError } from "../ui/ErrorPopups";
import { Avatar } from "../ui/Avatar";
import { CopyField } from "../ui/CopyField";
import { stateKey } from "../queries";
import { teammateSettingsQuery } from "./ConfigurationSettings";
import { IconAction, NameSetting, ProjectLinks, readProjectSettings, Setting, type ProjectListActions } from "./ProjectSettings";
import { billingKey, billingQuery, TeamBilling, useBilling } from "./TeamBilling";
import { InactiveKeys } from "./SavedKeys";
import "./Settings.css";
import { DiscardIcon } from "../stateIcons";
import { askToShare } from "../ShareTeamDialog";
import { TeamSharing } from "./TeamSharing";
import { Tip } from "../Tip";

// Settings is only ever open signed in: no teams means Void's servers weren't reached (offline, or the checks' stand-in).
const unavailable = <p className="setting empty">Teams aren’t available right now</p>;
const MEMBERSHIP_INTERVAL = 15_000;

interface TeamProjectProps {
  cloud: CloudState;
  projects: Project[];
  actions: ProjectListActions;
}

const teamProjectsQuery = (account: string | undefined, teamId: string) => queryOptions({
  queryKey: ["team-projects", account, teamId],
  queryFn: () => api.teamProjects(teamId),
  staleTime: 0,
  refetchInterval: MEMBERSHIP_INTERVAL,
});

/**
 * Use live board state for the current team. Reading other teams' lists leaves the board and drafts in place. The current
 * team's own list is read too, though not shown: once another team's picked (a project's settings opened under it, a team
 * made or joined), this one's list is there in that frame, not a frame after.
 */
function TeamProjects({ cloud, projects, actions, teamId }: TeamProjectProps & { teamId: string | null }) {
  const client = useQueryClient();
  const current = teamId === cloud.currentTeam;
  const listed = useQuery({ ...teamProjectsQuery(cloud.me?.id, teamId ?? ""), enabled: !!teamId });
  // Only the current team's links have local IDs. Read keys and skills together so both are there on the first frame.
  const read = (id: string) => {
    const project = current && projects.find((p) => p.id === id);
    return project ? readProjectSettings(client, project, cloud) : Promise.resolve();
  };
  // Keep the team's project order and ignore stale links during a team or account switch.
  const links = (current ? projects : listed.data ?? []).filter((p) =>
    p.teamScope ? p.teamScope.teamId === teamId && p.teamScope.userId === cloud.me?.id : !("remote" in p && p.remote),
  );
  return (
    <div className="team-projects" data-current={current || undefined}>
      {!current && listed.isError && <p className="setting empty">Couldn’t load team projects</p>}
      {links.length > 0 && (
        <div className="team-project-list" role="group" aria-label={teamId ? "Team projects" : "Projects"}>
          <div className="team-project-label">{teamId ? "Team projects" : "Projects"}</div>
          <ProjectLinks projects={links} teamId={teamId} actions={actions} read={read} />
        </div>
      )}
      {current && <InactiveKeys cloud={cloud} />}
    </div>
  );
}

/**
 * Settings › Team: every team the account's in, as the team switcher lists them, a little apart; each team's owners rename it
 * (Edit), make a new invite link, take others out and (but the account's only team) delete it, and the others can leave it.
 * Under each team's members, Add a member, which shows its invite link lit (`show`: as Settings shows what a link points at).
 * A team this computer doesn't share with yet (main/sharing.ts) has no link to copy till it's asked first (Create link…, Add
 * a member). Last, Create a new team.
 */
export function TeamsSettings({ cloud, projects, actions, show, newTeam }: TeamProjectProps & { show: (el: HTMLElement) => void; newTeam: object | null }) {
  const billing = useBilling(cloud);
  // An owner can approve our request after we've already returned from the browser. Main publishes changes in AppState.
  useQuery({
    queryKey: ["team-memberships", cloud.me?.id],
    queryFn: () => api.refreshTeams().then(() => null),
    enabled: cloud.available,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: MEMBERSHIP_INTERVAL,
  });
  const links = (teamId: string | null) => <TeamProjects teamId={teamId} cloud={cloud} projects={projects} actions={actions} />;
  // No team to show: why, and this computer's projects, in a card of their own, as a team's are (Grok Build's, Dec 20).
  if (!cloud.available || cloud.teams.length === 0) return <div className="settings-card team-unavailable">{unavailable}{links(cloud.currentTeam)}</div>;
  // The team's invite link: the field in its settings, the button's.
  const showInvite = (button: HTMLElement) => {
    const link = button.closest(".team-settings")?.querySelector<HTMLElement>(".copy-field > .input");
    if (link) show(link);
  };
  return (
    <>
      {cloud.teams.map((team) => (
        <div key={team.id} className="team-settings" data-team={team.id}>
          <TeamSettings billing={billing} team={team} me={cloud.me?.id} shared={!!cloud.shared?.includes(team.id)} owners={!!cloud.unshared} deletable={cloud.teams.length > 1} onAddMember={showInvite}>
            {links(team.id)}
          </TeamSettings>
        </div>
      ))}
      <CreateTeam asked={newTeam} />
    </>
  );
}

/**
 * Inviting someone to a team this computer doesn't share with yet asks first (ShareTeamDialog.tsx: what Void stores, and
 * how). Shared with then, Add a member shows its link lit once it's there, as it does at once for a team shared with.
 */
function useInviteFirst(team: Team, { shared, owners }: { shared: boolean; owners: boolean }, link: string | undefined, onAddMember: ((button: HTMLElement) => void) | undefined) {
  const confirm = useConfirm();
  const lightLater = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!shared || !link || !lightLater.current) return;
    onAddMember?.(lightLater.current);
    lightLater.current = null;
  }, [shared, link, onAddMember]);
  const ask = (button: HTMLElement | null) => {
    lightLater.current = button;
    void askToShare(confirm, team, false, owners)
      .then((yes) => { if (!yes) lightLater.current = null; })
      .catch((err: unknown) => showError("Couldn’t share with the team", err));
  };
  const addMember = (button: HTMLElement) => (shared ? onAddMember?.(button) : ask(button));
  return { ask, addMember };
}

/** Out of a team, asked first: Delete team (its owners': gone for everyone) or Leave team. */
function useTeamExits(team: Team) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const asked = (question: Confirmation, failed: string, action: () => Promise<unknown>) =>
    void confirm(question).then((yes) => yes && action()).catch((err: unknown) => showError(failed, err));
  const deleteTeam = () =>
    asked({ title: `Delete ${team.name}?`, description: "This will delete everything in the team, and can't be undone. Are you sure?", action: "Delete", danger: true, typed: team.name }, `Couldn’t delete ${team.name}`, async () => {
      await api.deleteTeam(team.id);
      await client.invalidateQueries({ queryKey: stateKey });
    });
  const leave = () =>
    asked({ title: `Leave ${team.name}?`, description: `You’ll lose access to ${team.name}. Are you sure you want to continue?`, action: "Leave", danger: true }, `Couldn’t leave ${team.name}`, async () => {
      await api.leaveTeam(team.id);
      await client.invalidateQueries({ queryKey: stateKey });
    });
  return { deleteTeam, leave };
}

/** Invite people…'s: the team picked in the sidebar's settings, as Settings › Team has them. */
export function ShareSettings({ cloud, billing, showBilling }: { cloud: CloudState; billing: ReturnType<typeof useBilling>; showBilling: boolean }) {
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  if (!cloud.available || !team) return unavailable;
  return <TeamSettings billing={billing} showBilling={showBilling} key={team.id} team={team} me={cloud.me?.id} shared={!!cloud.shared?.includes(team.id)} owners={!!cloud.unshared} inviteOnly />;
}

/** A team's members, and its invite link: read as the teams are known (TeamsSettings), so its rows are there as it opens. */
export const teamMembersQuery = (teamId: string) => queryOptions({ queryKey: ["team-members", teamId], queryFn: () => api.teamMembers(teamId) });
export const inviteLinkQuery = (teamId: string) => queryOptions({ queryKey: ["invite-link", teamId], queryFn: () => api.inviteLink(teamId), staleTime: Infinity });
/** Whether it's locked: read again as Settings opens, so a lock from another computer or owner shows. */
const inviteLockQuery = (teamId: string) => queryOptions({ queryKey: ["invite-lock", teamId], queryFn: () => api.inviteLocked(teamId), staleTime: 0 });

/** Every team's members and invite link (one each, made once), read as the teams are known: their settings open whole. */
export function useTeamsRead(cloud: CloudState) {
  const client = useQueryClient();
  // Keep both choices ready even without a cloud profile. A prefetch alone discards them before Settings opens.
  const account = cloud.me?.id;
  useQuery({ ...teammateSettingsQuery(account, "outgoing"), notifyOnChangeProps: [] });
  useQuery({ ...teammateSettingsQuery(account, "incoming"), notifyOnChangeProps: [] });
  const ids = cloud.available ? cloud.teams.map((t) => t.id).join(" ") : "";
  // Invite links only for teams shared with: one that isn't asks first (TeamSettings), and has none made till then.
  const shared = cloud.shared?.join(" ") ?? "";
  const owner = cloud.teams.some((t) => t.role === "owner") ? cloud.me?.id : undefined;
  useEffect(() => {
    if (!ids) return;
    if (owner) void client.prefetchQuery(billingQuery(owner));
    const back = () => {
      if (owner) void client.invalidateQueries({ queryKey: billingKey });
      void client.refetchQueries({ queryKey: ["team-members"], type: "active" }, { cancelRefetch: false });
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [client, ids, owner]);
  useEffect(() => {
    for (const id of ids.split(" ").filter(Boolean)) {
      void client.prefetchQuery(teamMembersQuery(id));
      if (shared.split(" ").includes(id)) {
        void client.prefetchQuery(inviteLinkQuery(id));
        void client.prefetchQuery(inviteLockQuery(id));
      }
      if (id !== cloud.currentTeam) void client.prefetchQuery(teamProjectsQuery(account, id));
    }
  }, [account, client, cloud.currentTeam, ids, shared]);
}

/**
 * Its last row (the user's call, Dec 20: "delete team/leave team should go in last row with add a team member but on rhs"):
 * Add a member under its members, at their left, as every Add is under its list, the row's own: pointed at anywhere, the whole
 * row's lit, and a click anywhere adds (the user's call, Dec 31: "the whole row should light up except if you're over the
 * leave team"); Delete team (an owner's, but the account's only team) or Leave team at its right, a button of its own over it.
 */
function TeamEnd({ owner, onAddMember, onDelete, onLeave }: { owner: boolean; onAddMember: (button: HTMLElement) => void; onDelete: (() => void) | null; onLeave: () => void }) {
  const end = owner ? onDelete : onLeave;
  return (
    <div className="share-add">
      <button type="button" className="add-row" onClick={(e) => onAddMember(e.currentTarget)}>
        <Plus size={14} />
        <span className="label">Add a member</span>
      </button>
      {end && (
        <button type="button" className="button share-end" onClick={end}>
          {owner ? "Delete team" : "Leave team"}
        </button>
      )}
    </div>
  );
}

function TeamSettings({ team, me, shared, owners = false, deletable, billing, showBilling = true, inviteOnly = false, onAddMember, children }: {
  team: Team;
  me: string | undefined;
  /** This computer shares with it (main/sharing.ts): else inviting anyone asks first, and there's no link till then. */
  shared: boolean;
  /** Its owners decide whether it shares, for everyone in it (CloudState's unshared): Team sharing, their switch. */
  owners?: boolean;
  deletable?: boolean;
  inviteOnly?: boolean;
  billing: ReturnType<typeof useBilling>;
  showBilling?: boolean;
  /** Settings › Team's: Add a member, its last row, with Delete team or Leave team (TeamEnd). */
  onAddMember?: (button: HTMLElement) => void;
  children?: ReactNode;
}) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const owner = team.role === "owner";
  const link = useQuery({ ...inviteLinkQuery(team.id), enabled: shared }).data;
  const invite = useInviteFirst(team, { shared, owners }, link, onAddMember);
  // Refresh only displayed rosters. A join and a departure can leave the billed seat count unchanged.
  const { data: members = [] } = useQuery({ ...teamMembersQuery(team.id), staleTime: 0, refetchInterval: MEMBERSHIP_INTERVAL });
  const attempt = (failed: string, action: () => Promise<unknown>) => void action().catch((err: unknown) => showError(failed, err));
  const asked = (question: Confirmation, failed: string, action: () => Promise<unknown>) => void confirm(question).then((yes) => yes && attempt(failed, action));
  const reset = () =>
    asked({ title: "Reset the invite link?", description: "The current link will stop working.", action: "Reset link" }, "Couldn’t reset the link", async () =>
      client.setQueryData(["invite-link", team.id], await api.resetInvite(team.id)),
    );
  const remove = (userId: string, name: string) =>
    asked({ title: `Remove ${name}?`, description: `${name} will lose access to ${team.name}. Are you sure you want to continue?`, action: "Remove", danger: true }, `Couldn’t remove ${name}`, async () => {
      await api.removeMember(team.id, userId);
      await Promise.all([client.invalidateQueries({ queryKey: ["team-members", team.id] }), client.invalidateQueries({ queryKey: billingKey }), client.invalidateQueries({ queryKey: ["saved-keys", "team", team.id] })]);
    });
  const { deleteTeam, leave } = useTeamExits(team);
  return (
    <>
      {!inviteOnly && (owner ? (
        <TeamName key={team.name} team={team} />
      ) : (
        // Its name where an owner's field is, rightmost (the user's rule, Dec 20: "if it is not currently editable but eg for
        // someone else on the team it is, it should consistently go in the place where it is editable").
        <Setting label="Name">
          <span className="setting-readonly">{team.name}</span>
        </Setting>
      ))}
      {children}
      {owner && showBilling && <TeamBilling teamId={team.id} billing={billing} />}
      {owners && <TeamSharing team={team} shared={shared} />}
      <InviteLink team={team} shared={shared} link={link} onCreate={() => invite.ask(null)} onReset={reset} />
      {/* Its members, a list under its label as every list in Settings is (the user's call, Dec 20: nothing floating). */}
      <Setting label="Members" className="list-setting share-members">
        <ul className="setting-list">
          {members.map((member) => (
            <li key={member.userId} className={member.role === "owner" ? "share-member share-owner" : "share-member"}>
              <span className="share-person">
                <Avatar name={member.name} />
                <span className="share-name">{member.name}</span>
                {member.githubLogin && <span className="share-detail">{member.githubLogin}</span>}
                {member.role === "owner" && <span className="share-detail">Owner</span>}
              </span>
              {owner && member.userId !== me && <IconAction label="Remove member" onClick={() => remove(member.userId, member.name)}><UserMinus size={14} /></IconAction>}
            </li>
          ))}
        </ul>
      </Setting>
      {onAddMember && <TeamEnd owner={owner} onAddMember={invite.addMember} onDelete={deletable ? deleteTeam : null} onLeave={leave} />}
    </>
  );
}

/**
 * Its invite link to copy rightmost (what's clicked goes at the row's right); right beside it, Lock link (the user's call,
 * Dec 20: "a lock symbol next to the invite link"), then Reset link, both its owners'. Locked, nobody new joins with the link
 * (supabase/migrations' lock_invite_links), and unlocked it works again; others see the lock where it is, muted. A team not
 * shared with yet, Create link…, which asks first (main/sharing.ts: inviting anyone shares with it).
 */
function InviteLink({ team, shared, link, onCreate, onReset }: { team: Team; shared: boolean; link: string | undefined; onCreate: () => void; onReset: () => void }) {
  const client = useQueryClient();
  const owner = team.role === "owner";
  const { queryKey } = inviteLockQuery(team.id);
  const locked = useQuery({ ...inviteLockQuery(team.id), enabled: shared }).data ?? false;
  const lock = () => {
    client.setQueryData(queryKey, !locked);
    void api.lockInvite(team.id, !locked).then(
      (now) => client.setQueryData(queryKey, now),
      (err: unknown) => {
        client.setQueryData(queryKey, locked);
        showError(locked ? "Couldn’t unlock the invite link" : "Couldn’t lock the invite link", err);
      },
    );
  };
  return (
    <Setting label="Invite link">
      {shared && owner && <IconAction label="Reset link" busy={!link} onClick={onReset}><DiscardIcon size={14} /></IconAction>}
      {shared && owner && <IconAction label={locked ? "Unlock link" : "Lock link"} onClick={lock}>{locked ? <Lock size={14} /> : <LockOpen size={14} />}</IconAction>}
      {shared && !owner && locked && (
        <Tip label="Locked by an owner">
          <span className="setting-action setting-state" role="img" aria-label="Locked"><Lock size={14} /></span>
        </Tip>
      )}
      {shared ? <CopyField value={link} label="Invite link" onCopied={() => void api.trackInviteCopied()} /> : <button type="button" className="button" onClick={onCreate}>Create link…</button>}
    </Setting>
  );
}

/** Team owners can edit the name from Settings. The invite dialog already names the team in its title. */
function TeamName({ team }: { team: Team }) {
  // What it was renamed to, till the team's name is that (this is keyed to it) or renaming it failed.
  const [saved, setSaved] = useState<string | null>(null);
  const name = saved ?? team.name;
  const rename = (next: string) => {
    setSaved(next);
    void api.renameTeam(team.id, next).catch((err: unknown) => {
      setSaved(null);
      showError("Couldn’t rename the team", err);
    });
  };
  return <NameSetting name={name} label="Team name" onRename={rename} />;
}

/**
 * Create a new team: New team, which becomes a field for its name and Create team beside it. Enter or Create team makes it,
 * its maker its owner, and it's the team picked (theirs alone: nothing's shared with it till they invite someone, asked first:
 * main/sharing.ts); with nothing typed, nothing's made and New team's back, as on Escape or a click away. A click away with a
 * name typed leaves it as it is. `asked`, a link to it (Invite people…'s New team), each afresh: its field open, ready to type
 * in, as Add provider's list opens.
 */
function CreateTeam({ asked }: { asked: object | null }) {
  const client = useQueryClient();
  const [naming, setNaming] = useState(false);
  const [creating, setCreating] = useState(false);
  const [seen, setSeen] = useState<object | null>(null);
  if (asked && asked !== seen) {
    setSeen(asked);
    setNaming(true);
  }
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (asked) field.current?.focus();
  }, [asked]);
  useOwnEscape(field);
  const create = () => {
    const name = field.current?.value.replace(/\s+/g, " ").trim();
    if (creating) return;
    if (!name) return setNaming(false);
    setCreating(true);
    void (async () => {
      await api.createTeam(name);
      setNaming(false);
      await client.invalidateQueries({ queryKey: stateKey });
    })().catch((err: unknown) => showError("Couldn’t make the team", err)).finally(() => setCreating(false));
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
          <input ref={field} className="input" aria-label="Team name" placeholder="Team name" autoFocus readOnly={creating} onKeyDown={(e) => e.key === "Escape" && setNaming(false)} />
          <button type="submit" className="button primary" aria-busy={creating || undefined}>Create team</button>
        </form>
      ) : (
        // Under the teams' cards, not in one: a button of its own, as an Add looks (Settings.css).
        <button type="button" className="button add-button" onClick={() => setNaming(true)}>
          <Plus size={14} />
          New team
        </button>
      )}
    </div>
  );
}
