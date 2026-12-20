import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Command } from "cmdk";
import { ChevronLeft, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import type { ConnectField, ConnectMethod, ProviderChoice, AiSettings as Settings, SignInWay } from "../../shared/types";
import { api, errorMessage, on } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useErrorPopup } from "../ui/ErrorPopups";
import { PERMISSIONS } from "../PermissionPicker";
import { Picker } from "../Picker";
import { aiSettingsKey as settingsKey, setAutoApprove, setDefaultModel, setChatMode, useAiSettings } from "../queries";
import { SearchField } from "../ui/SearchField";
import { IconAction, Setting } from "./ProjectSettings";
import { SignInTerminal } from "./SignInTerminal";
import "./Settings.css";

/**
 * The AI settings, and how a provider's connected or disconnected: each answers with the new settings, shown then (why one
 * failed shows in a popup: a connect's, its form's own, "Couldn’t connect …", not this one's too). Toggles' rows change theirs
 * at once instead (ChatSettings).
 */
function useAiSettingsChange() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: settingsKey, queryFn: api.getAiSettings });
  const shown = (next: Settings) => client.setQueryData(settingsKey, next);
  const change = useMutation({ mutationFn: (request: () => Promise<Settings>) => request(), onSuccess: shown });
  useErrorPopup(query.error, "Couldn’t load the AI settings", undefined, "ai-settings");
  useErrorPopup(change.error, "Couldn’t save the change");
  return {
    settings: query.data,
    change: (request: () => Promise<Settings>) => change.mutateAsync(request),
    connect: (request: () => Promise<Settings>) => request().then(shown),
  };
}

/** While a provider's being connected, what Escape does in Settings instead of closing it (stepping back out); null once there's none. */
interface Steps {
  onUnsavedChange: (unsaved: boolean) => void;
  onEscapeChange: (escape: (() => void) | null) => void;
}

/**
 * Settings › Providers: those replies can come from (connected here, found in the environment, or running on this
 * computer), and connecting another, as OpenCode does: any of models.dev's providers, each in its ways of signing in, or
 * any OpenAI-compatible API. `signIn`, a link to a coding agent's Sign in (signed out, a reply's popup said so): its form,
 * opened as it comes, each such link afresh.
 */
export function ProviderSettings({ active, onUnsavedChange, onEscapeChange, signIn }: Steps & { active: boolean; signIn: { agent: string } | null }) {
  const { settings, change, connect } = useAiSettingsChange();
  const confirm = useConfirm();
  const [connecting, setConnecting] = useState(false);
  const [linked, setLinked] = useState<{ link: { agent: string }; n: number } | null>(null);
  if (signIn && signIn !== linked?.link) {
    setLinked({ link: signIn, n: (linked?.n ?? 0) + 1 });
    setConnecting(true);
  }
  if (!settings) return null;
  // Its trash, asked first: signed out of, its models aren't offered (one found in the environment or running here too).
  const remove = ({ id, name }: { id: string; name: string }) =>
    void confirm({ title: `Remove ${name}?`, description: "You won't be able to use this provider's models unless you connect it again.", action: "Remove", danger: true }).then((yes) => {
      if (yes) void change(() => api.disconnectProvider(id)).catch(() => {});
    });
  const done = () => {
    setConnecting(false);
    setLinked(null);
    onUnsavedChange(false);
  };
  return (
    <>
      {settings.providers.map((p) => (
        <div key={p.id} className="setting">
          {/* How it's signed in, by its name (its value); its trash at the row's right, asked first. */}
          <span className="setting-label"><span className="setting-name">{p.name}</span><span className="setting-value provider-how">{p.how}</span></span>
          <IconAction label="Remove provider" onClick={() => remove(p)}><Trash2 size={14} /></IconAction>
        </div>
      ))}
      {/* With none yet, straight to the list. */}
      {connecting || settings.providers.length === 0 ? (
        <ConnectProvider
          key={linked?.n ?? 0}
          focusSearch={active || connecting}
          agent={linked?.link.agent ?? null}
          onConnect={(id, method, values) => connect(() => api.connectProvider(id, method, values)).then(done)}
          onSignIn={(id) => connect(() => api.signInProvider(id)).then(done)}
          onCancel={settings.providers.length > 0 ? done : undefined}
          onUnsavedChange={onUnsavedChange}
          onEscapeChange={onEscapeChange}
        />
      ) : (
        // Its words, at the left, as the page's other buttons are; while one's being added, the list or its form in its place.
        <div className="connect-buttons">
          <button type="button" className="button add-row connect-another" onClick={() => setConnecting(true)}>
            <Plus size={14} />
            Add a provider
          </button>
        </div>
      )}
    </>
  );
}

interface ConnectProviderProps extends Steps {
  focusSearch: boolean;
  /** A coding agent's name, whose form it opens on (a link to its Sign in); null, the list. */
  agent: string | null;
  onConnect: (id: string, method: ConnectMethod, values: Record<string, string>) => Promise<void>;
  /** A coding agent's Sign in (AgentSignIn). */
  onSignIn: (id: string) => Promise<void>;
  /** Back to the providers connected; none with none connected. */
  onCancel?: (() => void) | undefined;
}

/**
 * The providers to connect, searched, popular ones first (Claude Code and Codex, Recommended: its tag after their names), ×
 * at the search's right (as Escape) going back to those connected; then the one picked's ways of signing in.
 */
function ConnectProvider({ agent, focusSearch, onConnect, onSignIn, onCancel, onUnsavedChange, onEscapeChange }: ConnectProviderProps) {
  const choices = useQuery({ queryKey: ["provider-choices"], queryFn: api.providerChoices });
  useErrorPopup(choices.error, "Couldn’t load the providers");
  const [chosen, setChosen] = useState<ProviderChoice | null>(() => (agent && choices.data?.find((c) => c.agent && c.name === agent)) || null);
  // With none connected, there's nowhere to go back to, and Escape closes Settings; one picked, its form has its own.
  useEffect(() => {
    if (chosen || !onCancel) return;
    onEscapeChange(onCancel);
    return () => onEscapeChange(null);
  }, [chosen, onCancel, onEscapeChange]);
  if (chosen) {
    const back = () => {
      setChosen(null);
      onUnsavedChange(false);
    };
    return (
      <ConnectForm
        key={chosen.id}
        choice={chosen}
        onConnect={(method, values) => onConnect(chosen.id, method, values)}
        onSignIn={() => onSignIn(chosen.id)}
        onBack={back}
        onUnsavedChange={onUnsavedChange}
        onEscapeChange={onEscapeChange}
      />
    );
  }
  const group = (heading: string | undefined, shown: (c: ProviderChoice) => boolean) => (
    <Command.Group heading={heading}>
      {choices.data?.filter(shown).map((c) => (
        <Command.Item key={c.id} value={c.id} keywords={[c.name]} className="menu-item" onSelect={() => setChosen(c)}>
          <span className="label">{c.name}</span>
          {c.recommended && <span className="count">Recommended</span>}
        </Command.Item>
      ))}
    </Command.Group>
  );
  return (
    <div className="connect">
      {/* With no providers, this also mounts under other sections. An empty default makes cmdk select and scroll
          to its first item, so start with an unmatched value unless the user opened the picker. */}
      <Command className="command connect-list" label="Providers" defaultValue={focusSearch ? "" : "no selection"}>
        <SearchField close={onCancel ? { label: "Cancel", onClick: onCancel } : null}>
          <Command.Input className="command-input" placeholder="Search providers" autoFocus={focusSearch} />
        </SearchField>
        <Command.List className="command-list">
          {choices.isPending ? <Command.Loading>Loading providers…</Command.Loading> : <Command.Empty className="command-empty">No providers found</Command.Empty>}
          {choices.data && (
            <>
              {/* The coding agents, run as their own programs on the user's own plans, first, under no heading. */}
              {group(undefined, (c) => !!c.agent)}
              {group("Popular", (c) => !c.agent && !!c.popular)}
              {group("All providers", (c) => !c.agent && !c.popular)}
            </>
          )}
        </Command.List>
      </Command>
    </div>
  );
}

interface ConnectFormProps extends Steps {
  choice: ProviderChoice;
  onConnect: (method: ConnectMethod, values: Record<string, string>) => Promise<void>;
  onSignIn: () => Promise<void>;
  onBack: () => void;
}

/**
 * A provider's ways of signing in (when it has more than one), and what the one picked takes (a coding agent's, its Sign in);
 * its back button (as Escape) goes back to the list, what was typed dropped.
 */
function ConnectForm({ choice, onConnect, onSignIn, onBack, onUnsavedChange, onEscapeChange }: ConnectFormProps) {
  useEffect(() => {
    onEscapeChange(onBack);
    return () => onEscapeChange(null);
  }, [onBack, onEscapeChange]);
  const [option, setOption] = useState(choice.methods[0]);
  // The field already says “API key”, e.g. “OpenAI API key”.
  const fieldPrefix = option.method === "key" ? choice.name.replace(/ API$/i, "") : choice.name;
  // What's typed, by field; a field starts as what was found for it.
  const [typed, setTyped] = useState<Partial<Record<string, string>>>({});
  const valueOf = (f: ConnectField) => typed[f.name] ?? f.value ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, `Couldn’t connect ${choice.name}`);
  const unsaved = Object.values(typed).some((v) => v?.trim());
  useEffect(() => onUnsavedChange(unsaved), [unsaved, onUnsavedChange]);
  // Gone (Settings closed, say), nothing of it is unsaved.
  useEffect(() => () => onUnsavedChange(false), [onUnsavedChange]);
  const missing = option.fields.some((f) => !f.optional && !valueOf(f).trim());
  const submit = () => {
    setBusy(true);
    setError(null);
    onConnect(option.method, Object.fromEntries(option.fields.map((f) => [f.name, valueOf(f)]))).then(
      () => setTyped({}),
      (err: unknown) => {
        setError(errorMessage(err));
        setBusy(false);
      },
    );
  };
  return (
    <form
      className="connect"
      aria-label={`Connect ${choice.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing && !busy) submit();
      }}
    >
      <div className="connect-head">
        <button type="button" className="icon-button" aria-label="Back to providers" onClick={onBack}><ChevronLeft size={16} /></button>
        <span className="connect-title">{choice.name}</span>
      </div>
      {choice.methods.length > 1 && (
        <RadioGroup.Root className="connect-methods" aria-label="Sign in with" value={option.method} onValueChange={(m) => setOption(choice.methods.find((o) => o.method === m) ?? option)}>
          {choice.methods.map((m) => (
            <label key={m.method} className="connect-method">
              <RadioGroup.Item className="radio" value={m.method}><RadioGroup.Indicator className="radio-dot" /></RadioGroup.Item>
              <span>{m.label}</span>
            </label>
          ))}
        </RadioGroup.Root>
      )}
      {option.method === "cli" && <AgentSignIn choice={choice} onSignIn={onSignIn} />}
      {option.fields.map((f) => (
        <div key={f.name} className="setting">
          <span className="setting-label">
            <span className="setting-name">
              {f.label}
              {f.optional && <span className="setting-optional"> (optional)</span>}
            </span>
          </span>
          <FieldInput label={`${fieldPrefix} ${f.label}`} field={f} value={valueOf(f)} onChange={(v) => setTyped((all) => ({ ...all, [f.name]: v }))} />
        </div>
      ))}
      {/* Its words, as a plugin's Connect: a + here read as Add provider while one's being added. */}
      {option.method !== "cli" && (
        <div className="connect-buttons">
          <button type="submit" className="button primary" aria-label={`Connect ${choice.name}`} disabled={missing || busy}>
            Connect
          </button>
        </div>
      )}
    </form>
  );
}

/** What's said beside the spinner while a coding agent's sign-in goes on: first, whether it's signed in here already. */
const SIGNING_IN: Record<"checking" | SignInWay, string> = { checking: "Connecting", browser: "Waiting for your browser", terminal: "Waiting for you to sign in" };

/**
 * A coding agent's Sign in: connected at once if it's signed in on this computer already, else once its own sign-in's done,
 * run by the app (its page opened in the browser, or in a terminal shown here, typed in). Cancel, Back, or Settings closed
 * stop it; why it didn't sign in, in a popup.
 */
function AgentSignIn({ choice, onSignIn }: { choice: ProviderChoice; onSignIn: () => Promise<void> }) {
  const [going, setGoing] = useState<"checking" | SignInWay | null>(null);
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, `Couldn’t connect ${choice.name}`);
  // A sign-in this form started, not cancelled: what the main process says of it is this one's.
  const live = useRef(false);
  useEffect(
    () =>
      on("provider:sign-in", (id, way) => {
        if (id === choice.id && live.current) setGoing(way);
      }),
    [choice.id],
  );
  useEffect(
    () => () => {
      if (live.current) void api.cancelProviderSignIn();
    },
    [],
  );
  const start = () => {
    live.current = true;
    setError(null);
    setGoing("checking");
    onSignIn().then(
      () => {
        live.current = false;
      },
      (err: unknown) => {
        const cancelled = !live.current;
        live.current = false;
        setGoing(null);
        if (!cancelled) setError(errorMessage(err));
      },
    );
  };
  const cancel = () => {
    live.current = false;
    setGoing(null);
    void api.cancelProviderSignIn();
  };
  return (
    <>
      {going === "terminal" && <SignInTerminal />}
      <div className="connect-buttons">
        {going ? (
          <>
            <p className="waiting">
              <LoaderCircle size={14} className="spin" />
              {SIGNING_IN[going]}
            </p>
            <button type="button" className="button ghost" onClick={cancel}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="button primary" onClick={start}>
            Sign in
          </button>
        )}
      </div>
    </>
  );
}

/** A field to type in, or (with options found, like AWS profiles) to pick in. */
function FieldInput({ label, field, value, onChange }: { label: string; field: ConnectField; value: string; onChange: (value: string) => void }) {
  if (field.options?.length) return <Picker label={label} value={value} options={field.options.map((o) => ({ value: o, label: o }))} onChange={onChange} align="end" />;
  return <input type={field.secret ? "password" : "text"} aria-label={label} placeholder={field.placeholder ?? ""} value={value} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />;
}

/**
 * Settings › Toggles controls the default model, permissions and mode for new tasks. Each choice shows at once and is
 * then saved (queries.ts's aiSetting).
 */
export function ChatSettings() {
  const settings = useAiSettings();
  const hasModels = !!settings?.models.length;
  const permission = settings?.autoApprove ? "full" : "ask";
  return (
    <>
      <Setting label="Default model" disabled={!hasModels}>
        <Picker
          label="Default model"
          value={hasModels ? settings.model ?? "" : ""}
          disabled={!hasModels}
          placeholder={settings ? "No provider yet" : ""}
          groups={settings?.providers.map((p) => ({ label: p.name, options: settings.models.filter((m) => m.provider === p.id).map((m) => ({ value: m.id, label: m.label })) })) ?? []}
          onChange={setDefaultModel}
          align="end"
        />
      </Setting>
      {/* Picked as the input box's Permissions is, from the same two. */}
      <Setting label="Permissions" className="setting-choice" disabled={!settings}>
        <Picker label="Permissions" disabled={!settings} value={settings ? permission : ""} options={PERMISSIONS} onChange={(value) => setAutoApprove(value === "full")} align="end" />
      </Setting>
      <Setting label="New Task Mode" className="setting-choice" disabled={!settings}>
        <Picker label="New Task Mode" disabled={!settings} value={settings?.mode ?? ""} options={TASK_MODES} onChange={(value) => setChatMode(value === "spec" ? "spec" : "chat")} align="end" />
      </Setting>
    </>
  );
}

const TASK_MODES = [
  { value: "chat", label: "Chat mode (default)" },
  { value: "spec", label: "Spec mode (experimental)" },
];
