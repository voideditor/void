import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Blocks, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ImportableServer, PluginInfo, PluginInput, PluginStatus, RegistryServer } from "../../shared/types";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { Picker } from "../Picker";
import { Caret } from "../ui/Caret";
import { IconAction } from "../settings/ProjectSettings";
import { DialogClose } from "../ui/DialogClose";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { PageLoading } from "../ui/PageLoading";
import { SearchField } from "../ui/SearchField";
import { importedIcon, LOGOS } from "./logos";
import { PluginSources } from "./PluginSources";
import "./Plugins.css";

const pluginsKey = ["plugins"];

/** Read again as they change (main.tsx's plugins:changed). */
export function usePlugins({ fresh = false } = {}) {
  const query = useQuery({ queryKey: pluginsKey, queryFn: api.plugins, refetchOnMount: fresh ? "always" : true });
  // A proposal can finish on connection. Don't answer from a previous visit's cached status.
  return fresh && !query.isFetchedAfterMount ? undefined : query.data;
}

export const useImportable = () => useQuery({ queryKey: ["plugins-importable"], queryFn: api.importableServers }).data;

export const useRegistry = (search: string) =>
  useInfiniteQuery({
    queryKey: ["plugins-registry", search],
    queryFn: ({ pageParam }: { pageParam: string | null }) => api.pluginRegistry(search, pageParam),
    initialPageParam: null,
    getNextPageParam: (last) => last.next,
    // A search not answered yet (one typed past before its wait was up, then come back to) keeps the list there till its
    // own comes: never the list gone for a spinner, then back.
    placeholderData: keepPreviousData,
  });

export const addedAs = (plugins: PluginInfo[] | undefined, name: string, where?: string) => !!plugins?.some((p) => p.name === name || p.where === where);

const RUNS_HERE = "The plugin will run on your computer using this command:";

/** What's asked before a plugin's added: the keys its server asked for (any one will do), what one on the web requires, or a package's command, to install. */
type Asking = { key: string; title: string; about: string; inputs: PluginInput[]; go: (values: Record<string, string>) => void } & ({ kind: "keys" | "connect" } | { kind: "install"; command: string });

/** What's needed asked for first (and a package's command shown), then added; then signed in to, if its server asks, or keys asked for. */
export function useAdding() {
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState<string[]>([]);
  const signIn = (plugin: PluginInfo) => void api.signInPlugin(plugin.id).catch(() => {});
  const run = (key: string, title: string, task: () => Promise<PluginInfo | PluginInfo[]>) => {
    setBusy((all) => [...all, key]);
    void task()
      .then((done) => [done].flat().forEach(follow), (err: unknown) => showError(title, err))
      .finally(() => setBusy((all) => all.filter((k) => k !== key)));
  };
  const keys = ({ id, title, status }: PluginInfo) => {
    if (status.state !== "keys") return;
    const go = (values: Record<string, string>) => run(id, `Couldn’t connect ${title}`, () => api.setPluginKeys(id, values));
    setAsking({ kind: "keys", key: id, title, about: status.error ?? `${title} asks for a key to connect.`, inputs: status.inputs, go });
  };
  const follow = (plugin: PluginInfo) => (plugin.status.state === "sign-in" ? signIn(plugin) : keys(plugin));
  const retry = ({ id, title }: PluginInfo) => run(id, `Couldn’t connect ${title}`, () => api.reconnectPlugin(id));
  const add = (server: RegistryServer) => {
    const go = (values: Record<string, string>) => run(server.name, `Couldn’t add ${server.title}`, () => api.addPlugin(server.name, values, server.listing));
    const required = server.inputs.filter((input) => input.required).length;
    if (server.add === "remote" && required === 0) return go({});
    const asked = { key: server.name, title: server.title, inputs: server.inputs, go };
    if (server.add === "package") return setAsking({ ...asked, kind: "install", command: server.command, about: RUNS_HERE });
    setAsking({ ...asked, kind: "connect", about: `${server.title} needs ${required === 1 ? "this" : "these"} to connect.` });
  };
  const bringOver = (server: ImportableServer) => {
    const go = () => run(server.key, `Couldn’t add ${server.name}`, () => api.importServers([server.key]));
    if (/^https?:\/\//.test(server.where)) return go();
    setAsking({ kind: "install", key: server.key, title: server.name, about: RUNS_HERE, command: server.where, inputs: [], go });
  };
  return { busy, add, bringOver, signIn, keys, retry, dialog: asking && <AddDialog key={asking.key} asking={asking} onClose={() => setAsking(null)} /> };
}
type Adding = ReturnType<typeof useAdding>;

/** What's still to be typed before it's added: a key, any one of those asked for; else the first required field left empty. */
function missingInput(asking: Asking, inputs: PluginInput[], given: (input: PluginInput) => boolean) {
  if (asking.kind === "keys") return inputs.some(given) ? undefined : inputs.at(0);
  return inputs.find((input) => input.required && !given(input));
}

function AddDialog({ asking, onClose }: { asking: Asking; onClose: () => void }) {
  // A key prompt can arrive in another chat while this one's open. Each Add submits only its own form.
  const form = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, `Couldn’t add ${asking.title}`);
  const inputs = [...asking.inputs].sort((a, b) => Number(b.required) - Number(a.required));
  const given = (input: PluginInput) => !!values[input.id]?.trim();
  // Add's never off (Mathew's call, Dec 31: "in place never disabled"): pressed with what's needed missing (a key, any one of
  // those asked for; each required field), an error popup says what, its field focused, as Settings › Providers' Connect does.
  const missing = missingInput(asking, inputs, given);
  const install = asking.kind === "install";
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content className="alert">
          <Dialog.Title className="alert-title">{install ? `Add ${asking.title}?` : `Add ${asking.title}`}</Dialog.Title>
          <Dialog.Description className="alert-description">{asking.about}</Dialog.Description>
          <form
            id={form}
            className="alert-body"
            onSubmit={(event) => {
              event.preventDefault();
              if (missing) {
                setError(asking.kind === "keys" && inputs.length > 1 ? "Enter one of these keys." : `Enter ${missing.name}.`);
                event.currentTarget.querySelector<HTMLElement>(`input[aria-label="${CSS.escape(missing.name)}"]`)?.focus();
                return;
              }
              onClose();
              asking.go(values);
            }}
          >
            {install && <pre className="code">{asking.command}</pre>}
            {inputs.map((input, i) => (
              <label key={input.id} className="field">
                <span className="field-name">
                  {input.name}
                  {!input.required && <span className="field-optional"> (optional)</span>}
                </span>
                {input.description && <span className="field-about">{input.description}</span>}
                <input
                  className="input"
                  type={input.secret ? "password" : "text"}
                  aria-label={input.name}
                  autoFocus={i === 0}
                  autoComplete="off"
                  spellCheck={false}
                  value={values[input.id] ?? ""}
                  onChange={(event) => setValues((all) => ({ ...all, [input.id]: event.target.value }))}
                />
              </label>
            ))}
          </form>
          <div className="alert-buttons">
            {button("Cancel", onClose, "button")}
            <button type="submit" form={form} className="button primary" autoFocus={inputs.length === 0}>Add</button>
          </div>
          <Dialog.Close asChild><DialogClose /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** An icon's image, read by the app (the page loads no images from the web); none for a bundled one ("logo:"). */
const useIcon = (url: string | null | undefined) =>
  useQuery({ queryKey: ["plugin-logo", url], queryFn: () => api.pluginIcon(url ?? ""), enabled: !!url && !url.startsWith("logo:") }).data;

/**
 * docs/design.md, Logo: a curated one's, bundled ("logo:" and its slug), its brand's own for dark where it has one; else its
 * image, and its own for dark (`dark`) where its server gives one; or Blocks.
 */
export function Logo({ url, dark }: { url: string | null; dark?: string | undefined }) {
  const bundled = url?.startsWith("logo:") ? LOGOS[url.slice("logo:".length)] : undefined;
  const light = useIcon(bundled ? null : url);
  const shade = useIcon(bundled ? null : dark);
  if (bundled) return <span className={clsx("logo", bundled.mono && "logo-mono")} aria-hidden dangerouslySetInnerHTML={{ __html: bundled.markup }} />;
  if (light && shade) return <><img className="logo logo-light" src={light} alt="" /><img className="logo logo-dark" src={shade} alt="" /></>;
  if (light) return <img className="logo" src={light} alt="" />;
  return <span className="logo"><Blocks size={14} /></span>;
}

const spinner = (label: string) => <LoaderCircle size={14} className="spin plugin-spinner" aria-label={label} />;
// An Add's + before its word, in its box (the user's call, Dec 20: "Add buttons should have a + to their left in the box").
const button = (label: string, onClick: () => void, className = "button small") => (
  <button type="button" className={className} onClick={onClick}>
    {label === "Add" && <Plus size={14} />}
    {label}
  </button>
);
const attempt = (title: string, task: Promise<unknown>) => void task.catch((err: unknown) => showError(title, err));

/** A plugin that isn't added: its logo, name and what it does; at its end, a spinner while it's being added (`busy`). */
function Row({ id, name, icon, iconDark, detail, busy, end }: { id: string; name: string; icon: string | null; iconDark?: string | undefined; detail: ReactNode; busy: boolean; end: ReactNode }) {
  return (
    <div className="list-item large plugin-row" data-plugin={id}>
      <Logo url={icon} dark={iconDark} />
      <span className="label">{name}</span>
      {typeof detail === "string" ? <span className="list-detail">{detail}</span> : detail}
      <span className="plugin-end">{busy ? spinner("Adding") : end}</span>
    </div>
  );
}

export function RegistryRow({ server, added, adding }: { server: RegistryServer; added: boolean; adding: Adding }) {
  // Every one Add, whether it's on the web or a package (its dialog says which, if it asks anything).
  const end = added ? <span className="plugin-note">Added</span> : button("Add", () => adding.add(server));
  return <Row id={server.name} name={server.title} icon={server.icon} iconDark={server.iconDark} detail={server.description} busy={adding.busy.includes(server.name)} end={end} />;
}

const PERMISSIONS = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
];
// Under way, its ellipsis (the user's call, Dec 20: "connecting doesnt have Connecting...").
const WAITING: Record<PluginStatus["state"], string> = { connecting: "Connecting…", connected: "", "sign-in": "Sign in needed", "signing-in": "Signing in…", keys: "Needs a key", failed: "" };

/** What an added plugin's row says: its tools' count once it's connected; else why not, or what it's waiting on. */
const detailOf = (status: PluginStatus, tools: unknown[] | null, error: string | undefined) =>
  tools ? `${tools.length} ${tools.length === 1 ? "tool" : "tools"}` : (error ?? WAITING[status.state]);

function AddedRow({ plugin, adding }: { plugin: PluginInfo; adding: Adding }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const { id, title, status } = plugin;
  const tools = status.state === "connected" ? status.tools : null;
  const error = "error" in status ? status.error : undefined;
  // While it's under way, a spinner at the trash's left; a button (Sign in, Enter key, Retry, Cancel) rightmost, the trash at
  // its left (the user's rule, Dec 20: "black boxes in settings always go rightmost of the row, and other buttons on the right
  // must go to blackbox's left").
  const busy = adding.busy.includes(id) || status.state === "connecting";
  const boxes: Record<PluginStatus["state"], ReactNode> = {
    connecting: null,
    connected: null,
    "signing-in": button("Cancel", () => void api.cancelPluginSignIn(id), "button ghost small"),
    "sign-in": button("Sign in", () => adding.signIn(plugin)),
    keys: button("Enter key", () => adding.keys(plugin)),
    failed: button("Retry", () => attempt(`Couldn’t connect ${title}`, api.reconnectPlugin(id))),
  };
  const ask = { title: `Remove “${title}”?`, description: "Its sign-in and keys are forgotten too.", action: "Remove", danger: true };
  const remove = () => void confirm(ask).then((sure) => sure && attempt(`Couldn’t remove ${title}`, api.removePlugin(id)));
  // Connected, its name opens its tools; else nothing to open, never a button that's off (Mathew's call, Dec 31: "in place never
  // disabled"): its name alone, no caret, the caret's room kept (a tab that can't close has no ×).
  const name = (
    <>
      <Logo url={plugin.icon ?? importedIcon(title)} dark={plugin.iconDark} />
      <span className="label">{title}</span>
      <Caret room={!tools} />
      <span className={clsx("list-detail", error !== undefined && "plugin-failed")}>{detailOf(status, tools, error)}</span>
    </>
  );
  return (
    <div className="plugin-group">
      <div className="list-item large plugin-row" data-plugin={id}>
        {tools ? <button type="button" className="plugin-open" aria-expanded={open} onClick={() => setOpen((was) => !was)}>{name}</button> : <span className="plugin-open">{name}</span>}
        <span className="plugin-end">
          {busy ? spinner("Connecting") : status.state === "signing-in" && spinner("Signing in")}
          <IconAction label="Remove…" onClick={remove}><Trash2 size={14} /></IconAction>
          {!adding.busy.includes(id) && boxes[status.state]}
        </span>
      </div>
      {open && tools && (
        <div className="plugin-tools">
          {tools.map((tool) => (
            <div key={tool.name} className="list-item plugin-row" data-tool={tool.name}>
              <span className="label">{tool.title}</span>
              <span className="list-detail">{tool.description}</span>
              <span className="plugin-end">
                <Picker
                  label={`${tool.title}: ask first, or allow`}
                  value={tool.permission}
                  options={PERMISSIONS}
                  onChange={(value) => attempt(`Couldn’t change ${title}`, api.setToolPermission(id, tool.name, value === "allow" ? "allow" : "ask"))}
                  align="end"
                />
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** None without rows. */
function List({ title, rows, imports }: { title: string; rows: ReactNode[]; imports?: boolean }) {
  if (rows.length === 0) return null;
  return (
    <section className="plugins-part">
      <h2 className="section-label">{title}</h2>
      <div className={clsx("plugins-list", imports && "plugin-imports")}>{rows}</div>
    </section>
  );
}

function AllPlugins({ registry, plugins, adding }: { registry: ReturnType<typeof useRegistry>; plugins: PluginInfo[] | undefined; adding: Adding }) {
  useErrorPopup(registry.error, "Couldn’t load the plugins", () => void registry.refetch());
  const servers = registry.data?.pages.flatMap((page) => page.servers) ?? [];
  const end = useRef<HTMLDivElement>(null);
  // The last search's list, while this one's on its way, isn't this one's to fetch more of.
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isPlaceholderData } = registry;
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && hasNextPage && !isFetchingNextPage && !isPlaceholderData) void fetchNextPage();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, isPlaceholderData]);
  return (
    <section className="plugins-part">
      <h2 className="section-label">All plugins</h2>
      {registry.isPending && <PageLoading label="Loading the plugins" />}
      {registry.isSuccess && (
        <div className="plugins-list">
          {servers.length === 0 && <p className="list-item large empty plugins-empty">No plugins found</p>}
          {servers.map((server) => <RegistryRow key={server.name} server={server} added={addedAs(plugins, server.name)} adding={adding} />)}
        </div>
      )}
      <div ref={end} className="plugins-more">{isFetchingNextPage && <LoaderCircle size={14} className="spin" aria-label="Loading more" />}</div>
    </section>
  );
}

/**
 * The search the registry's answered (its list come, or why it couldn't): what every part's filtered by, so they change
 * together, never Added and In your other apps before All plugins.
 */
function useAnswered(search: string, registry: ReturnType<typeof useRegistry>) {
  const [answered, setAnswered] = useState(search);
  if (answered !== search && !registry.isPending && !registry.isPlaceholderData) setAnswered(search);
  return answered;
}

/** Settings › Plugins (docs/design.md, Layouts): those added; those in the user's other apps, to bring over; and the curated and registry's. */
export function PluginsPage() {
  const plugins = usePlugins();
  const found = useImportable();
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const registry = useRegistry(search);
  const answered = useAnswered(search, registry);
  const searchField = useRef<HTMLInputElement>(null);
  /** Clear: nothing typed, the search still there to type in. */
  const clear = () => {
    setTyped("");
    searchField.current?.focus();
  };
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const adding = useAdding();
  const matches = (...texts: string[]) => texts.some((text) => text.toLowerCase().includes(answered.toLowerCase()));
  const added = (plugins ?? []).filter((plugin) => matches(plugin.title, plugin.name));
  const offered = (found ?? []).filter((server) => !addedAs(plugins, server.key, server.where) && matches(server.name, server.app, ...server.alsoIn));
  return (
    // Searched, till the whole list's back: Settings' page has room for the list to get short, or long (Settings.css).
    <div className="plugins-page" data-searching={!!(typed || answered) || undefined}>
      <div className="plugins-scroll">
        <SearchField close={typed ? { label: "Clear", onClick: clear } : null}>
          <input ref={searchField} className="command-input" placeholder="Search plugins" aria-label="Search plugins" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />
        </SearchField>
        {/* Busy till what's typed is answered (its wait, then the registry's reply): the checks wait on it (e2e/lib/frames.js). */}
        <div aria-busy={typed.trim() !== search || registry.isPending || registry.isPlaceholderData}>
          <List title="Added" rows={added.map((plugin) => <AddedRow key={plugin.id} plugin={plugin} adding={adding} />)} />
          <List
            imports
            title="In your other apps"
            rows={offered.map((server) => (
              <Row key={server.key} id={server.key} name={server.name} icon={importedIcon(server.name)} detail={<PluginSources server={server} />} busy={adding.busy.includes(server.key)} end={button("Add", () => adding.bringOver(server))} />
            ))}
          />
          <AllPlugins registry={registry} plugins={plugins} adding={adding} />
        </div>
      </div>
      {adding.dialog}
    </div>
  );
}
