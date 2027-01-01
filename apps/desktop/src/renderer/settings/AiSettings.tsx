import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { ChevronLeft, Plus } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { baseProvider, offWords, SUGGESTED, titleOf } from "../../shared/providers";
import type { ConnectField, ConnectMethod, ProviderChoice, ProviderStatus, AiSettings as Settings } from "../../shared/types";
import { api, errorMessage } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useErrorPopup } from "../ui/ErrorPopups";
import { PERMISSIONS } from "../PermissionPicker";
import { Picker } from "../Picker";
import { ProviderIcon } from "../ProviderIcon";
import { aiSettingsKey, aiSettingsQuery, removeProvider, setAutoApprove, setDefaultModel, showAiSettings, useAiSettings, useDrawnWithChanges } from "../queries";
import { followLink } from "../settingsLinks";
import { SearchField } from "../ui/SearchField";
import { Setting } from "./ProjectSettings";
import { ProviderRow, SuggestedRow } from "./ProviderRows";
import { SignInButton, useSignIn } from "./SignIn";
import { SignInTerminal } from "./SignInTerminal";
import "./Settings.css";

/**
 * The AI settings, drawn with a change (a provider removed: removeProvider, gone at once, as Toggles' rows change theirs), and
 * how a provider's connected: it answers with the new settings, shown then (why one failed, in its form's own popup,
 * "Couldn’t connect …").
 */
function useAiSettingsChange() {
  useDrawnWithChanges(aiSettingsKey);
  const query = useQuery(aiSettingsQuery);
  useErrorPopup(query.error, "Couldn’t load the AI settings", undefined, "ai-settings");
  return { settings: query.data, connect: (request: () => Promise<Settings>) => request().then(showAiSettings) };
}

/** While a provider's being connected, what Escape does in Settings instead of closing it (stepping back out); null once there's none. */
interface Steps {
  onUnsavedChange: (unsaved: boolean) => void;
  onEscapeChange: (escape: (() => void) | null) => void;
}

/** Whether a row here has the agent's Sign in (`agent`, its name, or its account's title): it's lost, or not connected and suggested. */
const signsInHere = (providers: ProviderStatus[], agent: string) => {
  const its = providers.filter((p) => p.name === agent || titleOf(p, providers) === agent);
  return its.length > 0 ? its.some((p) => p.off && p.off !== "missing") : SUGGESTED.some((s) => s.name === agent);
};

/** A link that opens Providers on something (SettingsLink): their list to add one from, or a coding agent's Sign in. */
export type ProvidersLink = { to: "add-provider" } | { to: "sign-in"; agent: string };

/**
 * Settings › Providers: those replies can come from (connected here, found in the environment, or running on this
 * computer), those lost since among them, in place (Andrew's call, Dec 24: "just gets disabled instead of disappearing"),
 * never faded, saying why (Mathew's call, Dec 31: "in place never disabled"); Claude Code and Codex, each with its Sign in,
 * till they're connected; and
 * connecting another, as OpenCode does: any of models.dev's providers, each in its ways of signing in, or any
 * OpenAI-compatible API. `link`, each afresh as it comes: Add provider's (the model menu's +, the input box's, a reply that
 * needs one), their list open, its search ready to type in (the user's call, Dec 31: "the added provider thing should start
 * opened"); or a coding agent's Sign in (signed out, a reply's popup said so): its row's, or where it has none its form's,
 * opened.
 */
export function ProviderSettings({ onUnsavedChange, onEscapeChange, link }: Steps & { link: ProvidersLink | null }) {
  const { settings, connect } = useAiSettingsChange();
  const confirm = useConfirm();
  const [connecting, setConnecting] = useState(false);
  const [linked, setLinked] = useState<{ link: ProvidersLink; n: number } | null>(null);
  if (settings && link && link !== linked?.link) {
    setLinked({ link, n: (linked?.n ?? 0) + 1 });
    setConnecting(link.to === "add-provider" || !signsInHere(settings.providers, link.agent));
  }
  if (!settings) return null;
  const { providers } = settings;
  // Its trash, asked first: its models aren't offered then (one found in the environment or running here too). Gone in the
  // frame the question closes in, its models from every model menu with it.
  const remove = (provider: ProviderStatus) =>
    void confirm({ title: `Remove ${titleOf(provider, providers)}?`, description: "You won't be able to use this provider's models unless you connect it again.", action: "Remove", danger: true }).then((yes) => {
      if (yes) flushSync(() => removeProvider(provider.id));
    });
  const show = (adding: boolean) => {
    setLinked(null);
    setConnecting(adding);
  };
  const done = () => {
    show(false);
    onUnsavedChange(false);
  };
  // Another account's added from an agent's first row that's there.
  const adds = (p: ProviderStatus) => !!p.accounts && providers.find((other) => !other.off && baseProvider(other.id) === baseProvider(p.id)) === p;
  return (
    <>
      {providers.map((p) => <ProviderRow key={p.id} provider={p} title={titleOf(p, providers)} adds={adds(p)} onRemove={() => remove(p)} />)}
      {SUGGESTED.filter((s) => !providers.some((p) => baseProvider(p.id) === s.id)).map((s) => <SuggestedRow key={s.id} agent={s} />)}
      {connecting ? (
        <ConnectProvider
          key={linked?.n ?? 0}
          providers={providers}
          agent={linked?.link.to === "sign-in" ? linked.link.agent : null}
          onConnect={(id, method, values) => connect(() => api.connectProvider(id, method, values)).then(done)}
          onSignedIn={done}
          onCancel={done}
          onUnsavedChange={onUnsavedChange}
          onEscapeChange={onEscapeChange}
        />
      ) : (
        // Under them, the card's whole row, its words at the left (an Add row: Settings.css); while one's being added, the list
        // or its form in its place.
        <button type="button" className="add-row connect-another" onClick={() => show(true)}>
          <Plus size={14} />
          <span className="label">Add a provider</span>
        </button>
      )}
    </>
  );
}

interface ConnectProviderProps extends Steps {
  /** Those there already: another of one is another account of it, beside it. */
  providers: ProviderStatus[];
  /** A coding agent's name (or its account's title), whose form it opens on (a link to its Sign in); null, the list. */
  agent: string | null;
  onConnect: (id: string, method: ConnectMethod, values: Record<string, string>) => Promise<void>;
  /** A coding agent signed in to (AgentSignIn). */
  onSignedIn: () => void;
  /** Back to the providers connected. */
  onCancel: () => void;
}

/**
 * The providers to connect, searched, popular ones first (Claude Code and Codex, Recommended: its tag after their names; one
 * there already, Connected), each its logo before its name as a connected one's row has it (its name's first letter where
 * there's none), × at the search's right (as Escape) going back to those connected; then the one picked's ways of signing
 * in. Its search has the focus as it opens, its outline saying so, as a field's does.
 */
function ConnectProvider({ providers, agent, onConnect, onSignedIn, onCancel, onUnsavedChange, onEscapeChange }: ConnectProviderProps) {
  const choices = useQuery({ queryKey: ["provider-choices"], queryFn: api.providerChoices });
  useErrorPopup(choices.error, "Couldn’t load the providers");
  const [chosen, setChosen] = useState<ProviderChoice | null>(() => (agent && choices.data?.find((c) => c.agent && (c.name === agent || agent.startsWith(`${c.name} · `)))) || null);
  // One picked, its form has its own.
  useEffect(() => {
    if (chosen) return;
    onEscapeChange(onCancel);
    return () => onEscapeChange(null);
  }, [chosen, onCancel, onEscapeChange]);
  const connected = (c: ProviderChoice) => providers.some((p) => !p.off && baseProvider(p.id) === c.id);
  if (chosen) {
    const back = () => {
      setChosen(null);
      onUnsavedChange(false);
    };
    return (
      <ConnectForm
        key={chosen.id}
        choice={chosen}
        // Come to by a link to its Sign in, it's the one signed out that's meant, not another beside it.
        another={!agent && !!chosen.accounts && connected(chosen)}
        onConnect={(method, values) => onConnect(chosen.id, method, values)}
        onSignedIn={onSignedIn}
        onBack={back}
        onUnsavedChange={onUnsavedChange}
        onEscapeChange={onEscapeChange}
      />
    );
  }
  const tag = (c: ProviderChoice) => (connected(c) ? "Connected" : c.recommended && "Recommended");
  const group = (heading: string | undefined, shown: (c: ProviderChoice) => boolean) => (
    <Command.Group heading={heading}>
      {choices.data?.filter(shown).map((c) => (
        <Command.Item key={c.id} value={c.id} keywords={[c.name]} className="menu-item" onSelect={() => setChosen(c)}>
          <ProviderIcon provider={c} />
          <span className="label">{c.name}</span>
          {tag(c) && <span className="count">{tag(c)}</span>}
        </Command.Item>
      ))}
    </Command.Group>
  );
  return (
    <div className="connect">
      <Command className="command connect-list" label="Providers">
        <SearchField close={{ label: "Cancel", onClick: onCancel }}>
          <Command.Input className="command-input" placeholder="Search providers" autoFocus />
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
  /** It's connected already: this is another account of it, beside that. */
  another: boolean;
  onConnect: (method: ConnectMethod, values: Record<string, string>) => Promise<void>;
  onSignedIn: () => void;
  onBack: () => void;
}

/**
 * A provider's ways of signing in (when it has more than one), and what the one picked takes (a coding agent's, its Sign in);
 * its back button (as Escape) goes back to the list, what was typed dropped.
 */
function ConnectForm({ choice, another, onConnect, onSignedIn, onBack, onUnsavedChange, onEscapeChange }: ConnectFormProps) {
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
  // Connect's never off (Mathew's call, Dec 31: "in place never disabled"): pressed with a field missing, an error popup says
  // what, its field focused, as signing up's does (Welcome); while it connects, a press does nothing more.
  const missing = option.fields.find((f) => !f.optional && !valueOf(f).trim());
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
        if (busy) return;
        if (!missing) return submit();
        setError(`Enter the ${inSentence(missing.label)}.`);
        e.currentTarget.querySelector<HTMLElement>(`[aria-label="${CSS.escape(`${fieldPrefix} ${missing.label}`)}"]`)?.focus();
      }}
    >
      <div className="connect-head">
        <button type="button" className="icon-button" aria-label="Back to providers" onClick={onBack}><ChevronLeft size={16} /></button>
        <span className="connect-title">{choice.name}</span>
      </div>
      {another && <p className="connect-about">Adds another account beside the one you have.</p>}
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
      {option.method === "cli" && <AgentSignIn choice={choice} another={another} onDone={onSignedIn} />}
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
          <button type="submit" className="button primary" aria-label={`Connect ${choice.name}`} aria-busy={busy || undefined}>
            Connect
          </button>
        </div>
      )}
    </form>
  );
}

/** A field's name inside a sentence: its first letter small, but an acronym's (Region, “the region”; API key, “the API key”). */
const inSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);

/** A coding agent's Sign in (SignIn.tsx), its terminal over it where it signs in in one. */
function AgentSignIn({ choice, another, onDone }: { choice: ProviderChoice; another: boolean; onDone: () => void }) {
  const signIn = useSignIn({ id: choice.id, name: choice.name, another, onDone });
  return (
    <>
      {signIn.going === "terminal" && <SignInTerminal />}
      <div className="connect-buttons">
        <SignInButton {...signIn} />
      </div>
    </>
  );
}

/** A field to type in, or (with options found, like AWS profiles) to pick in. */
function FieldInput({ label, field, value, onChange }: { label: string; field: ConnectField; value: string; onChange: (value: string) => void }) {
  if (field.options?.length) return <Picker label={label} value={value} options={field.options.map((o) => ({ value: o, label: o }))} onChange={onChange} align="end" />;
  return <input type={field.secret ? "password" : "text"} aria-label={label} placeholder={field.placeholder ?? ""} value={value} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />;
}

/** The models to pick from, by provider; a lost one's not to be picked, but the one picked already stays, saying so. */
const modelGroups = ({ providers, models, model }: Settings) =>
  providers.map((p) => ({
    label: titleOf(p, providers),
    options: models.filter((m) => m.provider === p.id && (!m.off || m.id === model)).map((m) => ({ value: m.id, label: m.off ? `${m.label} (${offWords(p)})` : m.label })),
  }));

/**
 * Settings › Toggles controls the default model and permissions for new tasks. Each choice shows at once and is
 * then saved (queries.ts's aiSetting). Never dimmed or disabled (Mathew's call, Dec 31: "in place never disabled"): with no
 * provider, Default model goes to what's missing, Providers' list to add one (as Add provider does); till they're read, a
 * click on either does nothing.
 */
export function ChatSettings() {
  const settings = useAiSettings();
  const hasModels = !!settings?.models.length;
  const permission = settings?.autoApprove ? "full" : "ask";
  return (
    <>
      <Setting label="Default model">
        <Picker
          label="Default model"
          value={hasModels ? settings.model ?? "" : ""}
          waiting={!settings}
          instead={settings && !hasModels ? () => followLink({ to: "add-provider" }) : undefined}
          placeholder={settings ? "No provider yet" : ""}
          groups={settings ? modelGroups(settings) : []}
          onChange={setDefaultModel}
          align="end"
        />
      </Setting>
      {/* Picked as the input box's Permissions is, from the same two. */}
      <Setting label="Permissions" className="setting-choice">
        <Picker label="Permissions" waiting={!settings} value={settings ? permission : ""} options={PERMISSIONS} onChange={(value) => setAutoApprove(value === "full")} align="end" />
      </Setting>
    </>
  );
}
