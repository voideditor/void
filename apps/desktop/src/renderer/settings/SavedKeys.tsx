import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Trash2 } from "lucide-react";
import { canShareKey, type CloudState, type Project, type Team, type TeamKeyInfo } from "../../shared/types";
import { api } from "../api";
import { useConfirm, type Confirmation } from "../ConfirmDialog";
import { Picker } from "../Picker";
import { Tip } from "../Tip";
import { showError } from "../ui/ErrorPopups";
import { envVarsQuery, projectAccess, Setting, SettingScope } from "./ProjectSettings";

const scopes = [{ value: "local", label: "Local" }, { value: "shared", label: "Shared" }];
type Key = { name: string; shared?: TeamKeyInfo };

/** Only key names and revision ids are read here. Session commands fetch values separately. */
function useTeamKeys(cloud: CloudState, enabled = true) {
  const user = cloud.me?.id;
  const team = enabled && cloud.available && user ? cloud.teams.find((t) => t.id === cloud.currentTeam) : undefined;
  const query = useQuery({
    queryKey: ["saved-keys", "team", team?.id, user],
    queryFn: team && user ? () => api.teamKeys(team.id, user) : skipToken,
    staleTime: 0,
  });
  const unavailable = query.isError || query.isPaused;
  return { team, keys: unavailable ? [] : query.data ?? [], unavailable, ready: query.isSuccess && !query.isPaused, retry: query.refetch };
}

function useKeyChange() {
  const confirm = useConfirm();
  const client = useQueryClient();
  const mutation = useMutation({
    // A scope change must never be queued for a later connection or a different account.
    networkMode: "always",
    mutationFn: (change: () => Promise<void>) => change(),
    onError: (error) => showError("Couldn’t update the project key", error),
    onSettled: async () => {
      await Promise.all(["saved-keys", "env-vars"].map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
  const ask = (question: Confirmation, change: () => Promise<void>) => {
    void confirm(question).then((yes) => {
      if (yes) mutation.mutate(change);
    });
  };
  return { ask, pending: mutation.isPending };
}

function changeQuestion(team: Team, project: Project, name: string, shared: boolean): Confirmation {
  if (shared) return {
    title: `Make ${name} local?`,
    description: `Void will save this key on this computer for ${project.name}. Future commands on ${team.name} will lose access to the shared key. Void can’t recall copies people already made.`,
    action: "Make local",
  };
  return {
    title: `Share ${name} with ${team.name}?`,
    description: `Everyone on ${team.name} can access and copy this key. Commands in ${project.name} can read it. Moving it back to Local stops future access, but can’t recall copies.`,
    action: "Share key",
  };
}

function readOnly(label: string, reason: string) {
  return <Tip label={reason}><span className="list-detail" tabIndex={0} aria-description={reason}>{label}</span></Tip>;
}

function KeyScope({ item, project, team, collision, change }: {
  item: Key; project: Project; team: Team | undefined; collision: boolean; change: ReturnType<typeof useKeyChange>;
}) {
  const { name, shared } = item;
  const scope = project.gitScope;
  if (!canShareKey(name)) return readOnly("Local", "Only credential names such as API_KEY can be shared.");
  if (!team || !scope) return readOnly("Local", "Sharing requires an available team project.");
  if (shared && shared.ownerId !== scope.userId) return readOnly("Shared", "Only the person who shared this key can change or remove it.");
  const move = () => change.ask(changeQuestion(team, project, name, !!shared), () => api.changeKeyScope(project.id, scope, name, shared?.version ?? null));
  const reason = project.remote ? "Set up this project on this computer to change the key’s scope." : "Remove one copy before changing the scope.";
  return (
    <>
      {collision || project.remote ? readOnly(shared ? "Shared" : "Local", reason) : (
        <Picker label={`Scope of ${name} in ${project.name}`} options={scopes} value={shared ? "shared" : "local"} onChange={move} disabled={change.pending} align="end" />
      )}
      {shared && (
        <button
          type="button" className="icon-button small" disabled={change.pending} aria-label={`Remove shared ${name} from ${project.name}`}
          onClick={() => change.ask({
            title: `Remove ${name} from ${team.name}?`,
            description: `Future commands in ${project.name} will lose access to this shared key. Void can’t recall copies people already made.`,
            action: "Remove key", danger: true,
          }, () => api.removeTeamKey(scope, name, shared.version))}
        >
          <Trash2 size={14} />
        </button>
      )}
    </>
  );
}

/** A key's author can revoke it even if the team has removed its last project. */
export function InactiveKeys({ cloud }: { cloud: CloudState }) {
  const shared = useTeamKeys(cloud);
  const change = useKeyChange();
  const { team } = shared;
  const keys = shared.keys.filter((k) => k.removedProject && k.ownerId === cloud.me?.id);
  if (!team || !keys.length) return null;
  return (
    <Setting className="list-setting" label="Inactive keys">
      <div className="setting-list" role="group" aria-label="Inactive keys">
        <div className="key-note">These keys are inactive until someone adds the project back to {team.name}.</div>
        <ul className="setting-list">
          {keys.map(({ name, projectId, ownerId, removedProject, version }) => (
            <li key={version} className="saved-project-key">
              <KeyRound size={14} />
              <Tip label={name} cut><span className="setting-list-name">{name}</span></Tip>
              <span className="list-detail">{removedProject}</span>
              <button
                type="button" className="icon-button small" disabled={change.pending} aria-label={`Remove shared ${name} from ${removedProject}`}
                onClick={() => change.ask({
                  title: `Remove ${name} from ${team.name}?`,
                  description: `This key will no longer be available if someone adds ${removedProject} back to the team.`,
                  action: "Remove key", danger: true,
                }, () => api.removeTeamKey({ teamId: team.id, projectId, userId: ownerId }, name, version))}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Setting>
  );
}

/** The id of a local checkout and the id of the team's repository can differ. */
export function ProjectKeys({ project, cloud }: { project: Project; cloud: CloudState }) {
  const client = useQueryClient();
  const local = useQuery(envVarsQuery(project.id));
  const access = projectAccess(project, cloud);
  const shared = useTeamKeys(cloud, access === "owner" || access === "member");
  const change = useKeyChange();
  const names = local.data ?? [];
  const teamKeys = shared.keys.filter((k) => k.projectId === project.gitScope?.projectId && !k.removedProject);
  const entries: Key[] = [...names.map((name) => ({ name })), ...teamKeys.map((key) => ({ name: key.name, shared: key }))];
  const collisions = new Set(teamKeys.filter((k) => names.includes(k.name)).map((k) => k.name));
  const remove = (name: string) => void api.removeEnvVar(project.id, name).then(
    (left) => client.setQueryData(["env-vars", project.id], left),
    (err: unknown) => showError(`Couldn’t remove ${name}`, err),
  );
  const empty = local.isPending ? "" : "None";
  return (
    <>
      <div className={entries.length ? "setting list-setting" : "setting"} data-setting="Environment variables" aria-disabled={!entries.length}>
        {entries.length ? (
          <ul className="setting-list">
            {entries.sort((a, b) => a.name.localeCompare(b.name)).map((item) => (
              <li key={item.name + (item.shared ? ":shared" : ":local")} className="saved-project-key">
                <KeyRound size={14} />
                <Tip label={item.name} cut><span className="setting-list-name">{item.name}</span></Tip>
                {project.gitScope && <KeyScope item={item} project={project} team={shared.ready ? shared.team : undefined} collision={collisions.has(item.name)} change={change} />}
                {!item.shared && (
                  <button type="button" className="icon-button small" aria-label={`Remove ${item.name}`} disabled={change.pending} onClick={() => remove(item.name)}>
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : <span className="setting-value">{local.isError ? "Unavailable" : empty}</span>}
        {!project.gitScope && <SettingScope scope="local" />}
      </div>
      {shared.unavailable && (
        <div className="setting">
          <span className="setting-value">Shared keys unavailable. Local keys are still available.</span>
          <button type="button" className="button" onClick={() => void shared.retry()}>Retry</button>
        </div>
      )}
      {collisions.size > 0 && <div className="key-note">Local keys take priority over shared keys with the same name. Remove one copy to change the scope.</div>}
    </>
  );
}
