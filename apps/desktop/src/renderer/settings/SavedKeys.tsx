import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, KeyRound, Trash2 } from "lucide-react";
import { canShareKey, type AppState, type Project, type SavedKeyInfo, type Team, type TeamKeyInfo } from "../../shared/types";
import { api } from "../api";
import { useConfirm, type Confirmation } from "../ConfirmDialog";
import { Picker } from "../Picker";
import { Tip } from "../Tip";
import { showError } from "../ui/ErrorPopups";
import { Setting } from "./ProjectSettings";

const groups = [
  ["provider", "Providers"],
  ["project", "Projects"],
  ["plugin", "Plugins"],
] as const;

interface Props {
  projects: AppState["projects"];
  cloud: AppState["cloud"];
  openProject: (id: string) => void;
  show: (id: "providers" | "plugins") => void;
}

const scopes = [{ value: "local", label: "Local" }, { value: "shared", label: "Shared" }];
type Key = SavedKeyInfo & { shared?: TeamKeyInfo };

/** A project's local id can be different on every machine. Match its team row only in the active account. */
function useTeamKeys(cloud: AppState["cloud"], projects: Project[]) {
  const user = cloud.me?.id;
  const team = cloud.available && user ? cloud.teams.find((t) => t.id === cloud.currentTeam) : undefined;
  const linked = projects.filter(({ gitScope }) => gitScope && gitScope.teamId === team?.id && gitScope.userId === user);
  const query = useQuery({
    queryKey: ["saved-keys", "team", team?.id, user],
    queryFn: team && user && linked.length ? () => api.teamKeys(team.id, user) : skipToken,
    staleTime: 0,
  });
  const unavailable = linked.length > 0 && (query.isError || query.isPaused);
  const rows: Key[] = [];
  if (!unavailable) {
    for (const shared of query.data ?? []) {
      const project = linked.find((p) => p.gitScope?.projectId === shared.projectId);
      if (project) rows.push({ kind: "project", id: project.id, name: project.name, label: shared.name, shared });
    }
  }
  return { team, linked, rows, unavailable, ready: query.isSuccess && !query.isPaused, retry: query.refetch };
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
  item: Key; project: Project | undefined; team: Team | undefined; collision: boolean; change: ReturnType<typeof useKeyChange>;
}) {
  const { label: name, shared } = item;
  const scope = project?.gitScope;
  if (!canShareKey(name)) return readOnly("Local", "Only credential names such as API_KEY can be shared.");
  if (!team || !project || !scope) return readOnly("Local", "Sharing requires an available team project.");
  if (shared && shared.ownerId !== scope.userId) return readOnly("Shared", "Only the person who shared this key can change or remove it.");
  const move = () => change.ask(changeQuestion(team, project, name, !!shared), () => api.changeKeyScope(project.id, scope, name, shared?.version ?? null));
  const reason = project.remote ? "Set up this project on this computer to change the key’s scope." : "Remove the local key to use the shared one.";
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

/** Names only. Follow a key to its existing controls, including the right project for a repeated variable name. */
export function SavedKeys({ projects, cloud, openProject, show }: Props) {
  const { data, isError, refetch } = useQuery({ queryKey: ["saved-keys"], queryFn: api.savedKeys, staleTime: 0, networkMode: "always" });
  const shared = useTeamKeys(cloud, projects);
  const change = useKeyChange();
  if (isError) return (
    <div className="setting">
      <span className="setting-value">Couldn’t load saved keys.</span>
      <button type="button" className="button" onClick={() => void refetch()}>Retry</button>
    </div>
  );
  if (!data) return <div className="setting" aria-busy="true" />;
  // Keep each project key in place as its scope changes, and put a local override beside its shared key.
  const entries: Key[] = [...data, ...shared.rows].sort((a, b) => a.name.localeCompare(b.name) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const collisions = shared.rows.filter((s) => data.some((k) => k.kind === "project" && k.id === s.id && k.label === s.label));
  const row = (item: Key) => {
    const { kind, name, id, label } = item;
    const project = kind === "project" ? projects.find((p) => p.id === id) : undefined;
    const title = kind === "project" ? label : name;
    const field = kind === "provider" && label === "API key" ? "All projects" : label;
    const detail = kind === "project" ? project?.name ?? name : field;
    const open = kind === "project" ? project && (() => openProject(id)) : () => show(kind === "plugin" ? "plugins" : "providers");
    const key = JSON.stringify([id, label, !!item.shared]);
    const link = (
      <button type="button" key={key} className="list-item saved-key" disabled={!open} onClick={open}>
        <KeyRound size={14} />
        <Tip label={title} cut><span className="label">{title}</span></Tip>
        <Tip label={detail} cut><span className="list-detail">{detail}</span></Tip>
        {open && <ChevronRight size={14} />}
      </button>
    );
    if (kind !== "project") return link;
    const team = shared.ready && project && shared.linked.includes(project) ? shared.team : undefined;
    const collision = collisions.some((k) => k.id === id && k.label === label);
    return (
      <div key={key} className="saved-project-key">
        {link}
        <KeyScope item={item} project={project} team={team} collision={collision} change={change} />
      </div>
    );
  };
  const local = data.length ? "Encrypted on this computer. Values are hidden." : "No API keys saved on this computer.";
  const summary = shared.team && shared.linked.length && entries.length ? `Values are hidden here. Everyone on ${shared.team.name} can copy shared keys.` : local;
  return (
    <>
      <div className="setting"><Tip label={summary} cut><span className="setting-value">{summary}</span></Tip></div>
      {shared.unavailable && (
        <div className="setting">
          <span className="setting-value">Shared keys unavailable. Local keys are still available.</span>
          <button type="button" className="button" onClick={() => void shared.retry()}>Retry</button>
        </div>
      )}
      {collisions.length > 0 && <div className="key-note">Local keys take priority over shared keys with the same name. Remove the local key in Project settings to use the shared key.</div>}
      {groups.map(([kind, label]) => {
        const keys = entries.filter((k) => k.kind === kind);
        return keys.length > 0 && (
          <Setting key={kind} className="list-setting" label={label}>
            <div className="setting-list" role="group" aria-label={label}>{keys.map(row)}</div>
          </Setting>
        );
      })}
    </>
  );
}
