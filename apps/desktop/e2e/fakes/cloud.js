// A stand-in for Void's cloud (Supabase), for the checks: its REST API over the tables the app uses, kept in memory, each
// request answered as row level security has it for whoever it's from (their teams' rows only, as
// supabase/migrations say); the functions the app calls; and a session for the app to keep, as signed in (signIn). Not its
// realtime unless asked (fakeCloud(rows, { realtime: true })). Enough of PostgREST for what the app sends:
// select with embeds (!inner too) and filters on them, eq, neq, gt(e), lt(e), in, is, (i)like, the full-text searches,
// or, order, offset, limit; inserts, upserts, updates and deletes, each undone if it's refused or breaks a unique key (as
// checked when it ends: the migrations' are deferred). Refused as the database does: what isn't theirs to write, and what a
// row keeps once it's made. A table's writes refused, with what's said, as a check sets cloud.refusing; a URL past 16 KB
// refused, as the API's gateway does. What it refused, whichever way, is in cloud.refused.
// Usage: const cloud = await fakeCloud(rows); launch with VOID_SUPABASE_URL=cloud.url; cloud.signIn(dataDir); cloud.db.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const TABLES = ["profiles", "devices", "orgs", "org_members", "projects", "tasks", "task_chats", "messages", "chat_inbox", "pr_bots", "pr_bot_runs", "pr_bot_reviews", "pr_bot_learnings", "memories", "skills"];
/** What an embed joins on: the row's column and the embedded table's. */
const JOINS = { "tasks.projects": ["project_id", "id"], "messages.task_chats": ["chat_id", "id"], "task_chats.tasks": ["task_id", "id"] };
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns", "or"]);
/** Each table's unique keys besides its id, as supabase/migrations names them. */
const UNIQUE = { messages: { messages_chat_seq: ["chat_id", "seq"] }, projects: { projects_org_id_repo_key: ["org_id", "repo"] }, pr_bot_reviews: { pr_bot_reviews_bot_id_head_sha_key: ["bot_id", "head_sha"] } };
const now = () => new Date().toISOString();
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** "id,title,projects(repo),task_chats!inner(task_id,tasks!inner(org_id))" as a tree: columns, *, embeds. */
function parseSelect(s) {
  let i = 0;
  const list = () => {
    const out = [];
    while (i < s.length && s[i] !== ")") {
      let name = "";
      while (i < s.length && !",()".includes(s[i])) name += s[i++];
      name = name.trim();
      if (s[i] === "(") {
        i++;
        const fields = list();
        i++;
        const [table, hint] = name.split("!");
        out.push({ embed: table, inner: hint === "inner", fields });
      } else if (name === "*") out.push({ star: true });
      else if (name) out.push({ col: name });
      if (s[i] === ",") i++;
    }
    return out;
  };
  return list();
}

/** Split on commas outside parentheses and quotes. */
function splitTop(s) {
  const parts = [];
  let depth = 0;
  let quoted = false;
  let part = "";
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    if (!quoted && c === "(") depth++;
    if (!quoted && c === ")") depth--;
    if (!quoted && depth === 0 && c === ",") {
      parts.push(part);
      part = "";
    } else part += c;
  }
  return [...parts, part].filter((p) => p !== "");
}

const listOf = (arg) => splitTop(arg.replace(/^\(|\)$/g, "")).map((v) => v.replace(/^"|"$/g, ""));
/** Every string in a value, as text: what a full-text search reads of JSON. */
const textOf = (value) => (typeof value === "string" ? value : JSON.stringify(value ?? "").replace(/"[\w-]+":/g, " ")).toLowerCase();
/** A word as English stemming roughly has it: "toggles" and "toggled" both "toggl". */
const stem = (word) => (word.length > 4 ? word.replace(/(?:ing|es|ed|s)$/, "") : word);

/** A websearch's words (and a plain one's): each, roughly stemmed, in the text; one with a minus not. */
function searched(value, query) {
  const text = textOf(value);
  const words = query.toLowerCase().replace(/"/g, " ").split(/\s+/).filter((w) => w && w !== "or");
  return words.every((w) => (w.startsWith("-") ? !text.includes(stem(w.slice(1))) : text.includes(stem(w))));
}

function compare(value, arg) {
  const [a, b] = [Date.parse(value), Date.parse(arg)];
  if (!Number.isNaN(a) && !Number.isNaN(b) && /\d{4}-\d\d-\d\d/.test(String(value))) return a - b;
  if (typeof value === "number") return value - Number(arg);
  return String(value).localeCompare(arg);
}

function test(value, op, arg) {
  switch (op) {
    case "eq":
      return value !== null && value !== undefined && String(value) === arg;
    case "neq":
      return value !== null && value !== undefined && String(value) !== arg;
    case "gt":
      return value != null && compare(value, arg) > 0;
    case "gte":
      return value != null && compare(value, arg) >= 0;
    case "lt":
      return value != null && compare(value, arg) < 0;
    case "lte":
      return value != null && compare(value, arg) <= 0;
    case "in":
      return value != null && listOf(arg).includes(String(value));
    case "is":
      return arg === "null" ? value == null : String(value) === arg;
    case "like":
    case "ilike": {
      const pattern = arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*");
      return value != null && new RegExp(`^${pattern}$`, op === "ilike" ? "is" : "s").test(String(value));
    }
    case "fts":
    case "plfts":
    case "phfts":
    case "wfts":
      return value != null && searched(value, arg);
    default:
      throw Object.assign(new Error(`The fake cloud doesn't know the operator ${op}.`), { code: "PGRST100" });
  }
}

/** "col.op.arg", "a.b.col" → "not.is.null", "wfts(english).words": a filter, its column's path through the embeds. */
function filterOf(key, value) {
  const not = value.startsWith("not.");
  const match = /^(\w+)(?:\([^)]*\))?\.([\s\S]*)$/.exec(not ? value.slice(4) : value);
  if (!match) throw Object.assign(new Error(`The fake cloud can't read the filter ${key}=${value}.`), { code: "PGRST100" });
  return { path: key.split("."), op: match[1], arg: match[2], not };
}

/** or=(a.eq.1,b.is.null): any of them. */
function orOf(value) {
  const filters = splitTop(value.replace(/^\(|\)$/g, "")).map((part) => {
    const dot = part.indexOf(".");
    return filterOf(part.slice(0, dot), part.slice(dot + 1));
  });
  return (row) => filters.some((f) => passes(row, f));
}

const at = (row, keys) => keys.reduce((value, key) => (value == null ? undefined : value[key]), row);
const passes = (row, f) => test(at(row, f.path), f.op, f.arg) !== f.not;

function order(rows, spec) {
  const keys = spec.split(",").map((part) => {
    const [col, dir] = part.split(".");
    return { col, desc: dir === "desc" };
  });
  return [...rows].sort((a, b) => {
    for (const { col, desc } of keys) {
      const [x, y] = [a[col], b[col]];
      if (x == null && y == null) continue;
      if (x == null || y == null) return x == null ? 1 : -1;
      const c = compare(x, String(y));
      if (c !== 0) return desc ? -c : c;
    }
    return 0;
  });
}

function project(row, tree) {
  const out = {};
  for (const f of tree) {
    if (f.star) for (const [k, v] of Object.entries(row)) if (!TABLES.includes(k)) out[k] = v;
    if (f.col) out[f.col] = row[f.col] ?? null;
    if (f.embed) out[f.embed] = row[f.embed] ? project(row[f.embed], f.fields) : null;
  }
  return out;
}

async function fakeCloud(seed, options = {}) {
  const db = Object.fromEntries(TABLES.map((t) => [t, (seed[t] ?? []).map((row) => ({ ...row }))]));
  // Private to the RPCs. The desktop can't change its subscription or write the ledger through REST.
  db.team_subscriptions = [...(seed.team_subscriptions ?? [])];
  db.team_sends = [...(seed.team_sends ?? [])];
  db.team_trials = (seed.team_trials ?? []).map((row) => ({ ...row }));
  db.projectKeys = (seed.projectKeys ?? []).map(({ owner_id, ...key }) => key);
  // A seeded team shares unless it says it doesn't, as teams already sharing stayed on (supabase/migrations' team_sharing);
  // one made here (create_team) starts off.
  for (const org of db.orgs) org.sharing ??= true;
  for (const row of db.profiles) {
    row.teammate_messages ??= "ask";
    row.outgoing_agent_messages ??= "immediate";
  }
  const people = new Map(db.profiles.map((p) => [p.id, p]));
  const member = (who, org) => db.org_members.some((m) => m.org_id === org && m.user_id === who);
  const shared = (task) => task && !task.deleted_at && db.projects.some((p) => p.id === task.project_id && !p.removed_at);
  const readable = {
    profiles: (who, r) => r.id === who,
    devices: (who, r) => r.user_id === who,
    orgs: (who, r) => member(who, r.id),
    org_members: (who, r) => member(who, r.org_id),
    projects: (who, r) => member(who, r.org_id),
    memories: (who, r) => member(who, r.org_id) && db.projects.some((p) => p.id === r.project_id && p.org_id === r.org_id && !p.removed_at),
    // A project's skills (project_skills): every member's to read and change, as its memories are to read.
    skills: (who, r) => member(who, r.org_id) && db.projects.some((p) => p.id === r.project_id && p.org_id === r.org_id && !p.removed_at),
    tasks: (who, r) => member(who, r.org_id),
    task_chats: (who, r) => db.tasks.some((t) => t.id === r.task_id && member(who, t.org_id)),
    messages: (who, r) => db.task_chats.some((c) => c.id === r.chat_id && readable.task_chats(who, c)),
    chat_inbox: (who, r) => (who === r.sender_id || who === r.owner_id || (r.status === "declined" && r.share_decline && member(who, r.org_id)))
      && member(r.owner_id, r.org_id) && member(r.sender_id, r.org_id)
      && db.tasks.some((t) => t.id === r.task_id && t.device_id === r.device_id && shared(t)),
    pr_bots: (who, r) => member(who, r.org_id),
    pr_bot_reviews: (who, r) => member(who, r.org_id),
    pr_bot_learnings: (who, r) => member(who, r.org_id),
    pr_bot_runs: (who, r) => db.projects.some((p) => p.id === r.project_id && member(who, p.org_id)),
  };
  const visible = (table, who) => db[table].filter((r) => readable[table](who, r));
  /** Ever since the app started: every request, as "GET tasks", "POST rpc/my_orgs". */
  const requests = [];
  /** Every request answered with an error, as { what: "POST task_chats", code, message }. */
  const refused = [];
  /** Fail writes by table name or a particular read by "GET table.columns". */
  const refusing = {};
  /** What an RPC ("rpc/name") answers instead of working it out. */
  const answering = {};
  /** Tables, RPCs, RPC overloads or triggers ("move_chat") a migration hasn't added yet. */
  const missing = new Set();

  /** A row with its embeds (each a row of its own table, as readable), or null if an !inner one has none. */
  function embedded(table, row, tree, who) {
    const out = { ...row };
    for (const f of tree.filter((f) => f.embed)) {
      const join = JOINS[`${table}.${f.embed}`];
      if (!join) throw Object.assign(new Error(`Could not find a relationship between '${table}' and '${f.embed}'`), { code: "PGRST200" });
      const found = visible(f.embed, who).find((r) => r[join[1]] === row[join[0]]);
      const inside = found ? embedded(f.embed, found, f.fields, who) : null;
      if (f.inner && !inside) return null;
      out[f.embed] = inside;
    }
    return out;
  }

  function read(table, params, who) {
    // A column a migration hasn't added yet ("chat_inbox.original_id"), asked for by name.
    for (const column of (params.get("select") ?? "").split(",")) {
      if (missing.has(`${table}.${column}`)) throw Object.assign(new Error(`column ${table}.${column} does not exist`), { code: "42703", status: 400 });
    }
    const tree = parseSelect(params.get("select") ?? "*");
    let rows = visible(table, who).map((r) => embedded(table, r, tree, who)).filter(Boolean);
    for (const [key, value] of params) {
      if (key === "or") rows = rows.filter(orOf(value));
      else if (!RESERVED.has(key)) {
        const f = filterOf(key, value);
        rows = rows.filter((row) => passes(row, f));
      }
    }
    if (params.get("order")) rows = order(rows, params.get("order"));
    if (params.get("offset")) rows = rows.slice(Number(params.get("offset")));
    if (params.get("limit")) rows = rows.slice(0, Number(params.get("limit")));
    return rows;
  }

  /** A request's change to the table, all of it or (refused, or one of its unique keys broken as it ends) none: Postgres's error. */
  function atOnce(table, change) {
    // With the requests teammates sent, which triggers change.
    const was = [table, "chat_inbox"].map((name) => [name, db[name].map((row) => ({ ...row }))]);
    try {
      const out = change();
      for (const [name, cols] of Object.entries(UNIQUE[table] ?? {})) {
        const keys = db[table].map((row) => JSON.stringify(cols.map((col) => row[col])));
        if (new Set(keys).size !== keys.length) throw Object.assign(new Error(`duplicate key value violates unique constraint "${name}"`), { code: "23505", status: 409 });
      }
      return out;
    } catch (err) {
      for (const [name, rows] of was) db[name] = rows;
      throw err;
    }
  }

  const DEFAULTS = {
    profiles: () => ({ teammate_messages: "ask", outgoing_agent_messages: "immediate" }),
    tasks: (who) => ({ creator_id: who, created_at: now(), updated_at: now(), deleted_at: null, rank: null, device_id: null, branch: null, pr_number: null, pr_url: null, status: "unassigned" }),
    projects: (who) => ({ id: randomUUID(), created_by: who, created_at: now(), removed_at: null }),
    memories: (who) => ({ id: randomUUID(), created_by: who, created_at: now(), updated_at: now(), version: 1, origin: "manual", source_task_id: null }),
    skills: (who) => ({ id: randomUUID(), created_by: who, updated_by: who, created_at: now(), updated_at: now(), version: 1, description: "", content: "" }),
    task_chats: () => ({ created_at: now(), updated_at: now(), branch: null, ordinal: 0, conversation_id: null }),
    messages: () => ({ created_at: now(), updated_at: now(), done: false, parts: [], is_app: false, sender_id: null, inbox_id: null, via_chat: false }),
    devices: (who) => ({ id: randomUUID(), user_id: who }),
    pr_bots: () => ({ id: randomUUID(), created_at: now(), enabled: true, trigger: null, model: null, effort: null, fast: null }),
    pr_bot_reviews: (who) => ({ id: randomUUID(), reviewer: who, status: "running", warned: false, summary: null, comment: null, comment_id: null, comment_url: null, created_at: now(), finished_at: null }),
    pr_bot_learnings: (who) => ({ id: randomUUID(), created_by: who, created_at: now(), updated_at: now() }),
  };

  const denied = (message) => Object.assign(new Error(message), { code: "42501", status: 403 });
  // As supabase/migrations' team_sharing: a team shares only while its owners' switch is on (`teamSharing: false`, a server
  // from before it: no column, and each computer says yes for itself), and nothing of its work goes up while it's off.
  const switches = options.teamSharing !== false;
  // A team with no row (a check that seeds none, driving the main process's modules itself) shares.
  const sharesOrg = (org) => {
    const row = db.orgs.find((o) => o.id === org);
    return !switches || !row || row.sharing === true;
  };
  const taskOrg = (task) => db.tasks.find((t) => t.id === task)?.org_id;
  const orgOf = {
    tasks: (r) => r.org_id, projects: (r) => r.org_id, memories: (r) => r.org_id, skills: (r) => r.org_id, pr_bots: (r) => r.org_id, pr_bot_reviews: (r) => r.org_id, pr_bot_learnings: (r) => r.org_id,
    task_chats: (r) => taskOrg(r.task_id),
    messages: (r) => taskOrg(db.task_chats.find((c) => c.id === r.chat_id)?.task_id),
  };
  const violates = (table) => denied(`new row violates row-level security policy for table "${table}"`);
  const refuseUnshared = (table, rows) => {
    if (orgOf[table] && rows.some((r) => !sharesOrg(orgOf[table](r)))) throw violates(table);
  };
  /** Whose sessions, chats and messages are whose to write: their creator's, while they're in the team. */
  const writable = {
    tasks: (who, r) => r.creator_id === who && member(who, r.org_id),
    task_chats: (who, r) => db.tasks.some((t) => t.id === r.task_id && writable.tasks(who, t)),
    messages: (who, r) => db.task_chats.some((c) => c.id === r.chat_id && writable.task_chats(who, c)),
    // As supabase/migrations' local_pr_bots: a review is its reviewer's alone to write, of a bot of the app's.
    pr_bot_reviews: (who, r) => r.reviewer === who && member(who, r.org_id) && db.pr_bots.some((b) => b.id === r.bot_id && b.org_id === r.org_id && b.trigger),
  };
  const mayWrite = (table, who, row) => !writable[table] || writable[table](who, row);
  const invalid = (message) => Object.assign(new Error(message), { code: "22023", status: 400 });
  const conversation = (chat) => chat.conversation_id ?? chat.id;
  function closeRequests(table, before, after) {
    const reset = table === "task_chats" && conversation(before) !== conversation(after);
    const moved = table === "tasks" && ((before.device_id ?? null) !== after.device_id || after.deleted_at);
    if (!reset && !moved) return;
    for (const r of db.chat_inbox) {
      if ((reset ? r.chat_id : r.task_id) === before.id && ["pending", "accepted"].includes(r.status)) {
        r.status = "declined";
        r.share_decline = false;
      }
    }
  }

  /**
   * As supabase/migrations' move_chat: a chat goes to another of its creator's sessions in the same team, what teammates sent
   * it with it (closed, on another computer's), and to no other; without that migration (`missing`), to none at all.
   */
  function moveChat(before, after) {
    if (before.task_id === after.task_id) return;
    if (missing.has("move_chat")) throw denied("task_chats.task_id can’t be changed.");
    const [from, to] = [before, after].map((chat) => db.tasks.find((t) => t.id === chat.task_id));
    if (!from || from.org_id !== to?.org_id || from.creator_id !== to.creator_id) throw denied("A chat can only move to another of its creator’s sessions in the same team.");
    for (const r of db.chat_inbox.filter((r) => r.chat_id === before.id)) {
      if ((from.device_id ?? null) !== (to.device_id ?? null) && ["pending", "accepted"].includes(r.status)) Object.assign(r, { status: "declined", share_decline: false });
      r.task_id = to.id;
    }
  }

  /** What a row keeps once it's made, as supabase/migrations' keep_columns: an update may send it again, not change it. */
  const KEEPS = { tasks: ["id", "project_id", "org_id", "creator_id"], task_chats: ["id"], messages: ["id", "chat_id"] };
  /** An update as the database's triggers have it: refused, or what follows from it. */
  function onUpdate(table, before, after) {
    const changed = (KEEPS[table] ?? []).find((col) => (before[col] ?? null) !== (after[col] ?? null));
    if (changed) throw denied(`${table}.${changed} can’t be changed.`);
    if (table === "task_chats") moveChat(before, after);
    closeRequests(table, before, after);
  }

  /** Whose a message is, as supabase/migrations' check_message_sender: a teammate's while what they sent that session is there to show it, or it's up as theirs already. */
  function attribute(who, row, before) {
    if (before?.inbox_id) {
      for (const col of ["inbox_id", "sender_id", "via_chat", "source_chat_id"]) row[col] = before[col];
      return;
    }
    const task = db.task_chats.find((c) => c.id === row.chat_id)?.task_id;
    const item = row.inbox_id && db.chat_inbox.find((r) => r.id === row.inbox_id && r.task_id === task && r.owner_id === who);
    if (row.inbox_id && !item) Object.assign(row, { inbox_id: null, sender_id: null, via_chat: false });
    row.source_chat_id = item?.source_chat_id ?? null;
  }

  /** Resolve the route from the chat every time, including when an offline host comes back. */
  function chatRoute(id, sender, viaChat, sending = false) {
    const chat = db.task_chats.find((c) => c.id === id);
    const task = chat && db.tasks.find((t) => t.id === chat.task_id);
    if (!shared(task) || !member(sender, task.org_id) || !member(task.creator_id, task.org_id)) return;
    const own = sender === task.creator_id;
    if (sending && (viaChat ? task.status === "unassigned" : own)) return;
    const profile = people.get(task.creator_id);
    if (!profile || !task.device_id || !db.devices.some((d) => d.id === task.device_id && d.user_id === task.creator_id)) return;
    return {
      chat_id: chat.id, conversation_id: conversation(chat), task_id: task.id, org_id: task.org_id,
      owner_id: task.creator_id, device_id: task.device_id, sender_id: sender, auto_send: (viaChat && own) || profile.teammate_messages === "immediate",
    };
  }

  function sharedSource(who, org, args) {
    const source = db.task_chats.find((c) => c.id === args.source_chat);
    if (!source || conversation(source) !== args.source_conversation) return null;
    const task = db.tasks.find((t) => t.id === source.task_id);
    return shared(task) && task.org_id === org && task.creator_id === who ? source.id : null;
  }

  function sendChatMessage(who, { chat, body, request_id, ...args }) {
    if (!request_id || typeof body !== "string" || !body.trim() || Array.from(body).length > 16_000) throw invalid("Enter a message of up to 16,000 characters.");
    // Only the agent overload can send to another device on the same account. It pins the approved route, even on retry.
    const extras = Object.keys(args).length;
    if (extras === 5 && missing.has("send_chat_message.source_chat")) {
      throw Object.assign(new Error("No matching function"), { code: "PGRST202", status: 404 });
    }
    const via_chat = extras > 0;
    const matches = (r) => (extras === 3 || extras === 5) && args.expected_owner === r.owner_id
      && args.expected_device === r.device_id && args.expected_conversation === r.conversation_id;
    const route = chatRoute(chat, who, via_chat, true);
    if (!route || (via_chat && !matches(route))) throw denied("This team chat is unavailable.");
    if (!sharesOrg(route.org_id)) throw denied("Team sharing is off for this team. Its owners can turn it on.");
    const previous = db.chat_inbox.find((r) => r.sender_id === who && r.request_id === request_id);
    if (previous) {
      if (previous.chat_id !== chat || previous.text !== body || !!previous.via_chat !== via_chat || (via_chat && !matches(previous))
        || (previous.source_chat_id && previous.source_chat_id !== args.source_chat)) throw invalid("Message request already used.");
      return previous.id;
    }
    const id = randomUUID();
    const source_chat_id = extras === 5 ? sharedSource(who, route.org_id, args) : null;
    db.chat_inbox.push({ ...route, id, request_id, via_chat, source_chat_id, text: body, status: "pending", share_decline: true, created_at: now() });
    return id;
  }

  function revokeChatMessage(who, { request_id }) {
    const row = db.chat_inbox.find((r) => r.id === request_id && r.sender_id === who);
    if (!row || !readable.chat_inbox(who, row)) throw denied("This request is no longer available.");
    if (row.status === "revoked") return;
    if (row.status !== "pending") throw invalid("Only pending messages can be revoked.");
    row.status = "revoked";
    row.text = "";
  }

  /** As supabase/migrations' edited_chat_requests: the new one sent as any is, in the old one's place, or nothing done. */
  function replaceChatMessage(who, { replaced, ...args }) {
    const old = db.chat_inbox.find((r) => r.id === replaced && r.sender_id === who && r.via_chat && r.chat_id === args.chat);
    if (!old || !readable.chat_inbox(who, old)) throw denied("This request is no longer available.");
    const original_id = old.original_id ?? old.id;
    const again = db.chat_inbox.find((r) => r.sender_id === who && r.request_id === args.request_id);
    if (again && (old.status !== "revoked" || again.original_id !== original_id)) throw invalid("Message request already used.");
    if (again) return sendChatMessage(who, args);
    if (old.status !== "pending") throw invalid("Only pending messages can be replaced.");
    const seats = answering["rpc/team_sync_limit"] ?? RPC.team_sync_limit(who, { org: old.org_id });
    if (seats > 0) throw Object.assign(new Error("Free message limit reached"), { code: "PT402", status: 402 });
    const id = sendChatMessage(who, args);
    Object.assign(old, { status: "revoked", text: "" });
    Object.assign(db.chat_inbox.find((r) => r.id === id), { created_at: old.created_at, edited_at: now(), original_id });
    return id;
  }

  function respondChatMessage(who, { request_id, device, decision }) {
    const row = db.chat_inbox.find((r) => r.id === request_id);
    const route = row && chatRoute(row.chat_id, row.sender_id, row.via_chat);
    if (!route || route.owner_id !== who || row.owner_id !== who || route.device_id !== device || row.device_id !== device
      || row.conversation_id !== route.conversation_id || (decision === "auto" && !(row.auto_send && route.auto_send))) {
      throw denied("This message can’t be delivered.");
    }
    if (["auto", "accept"].includes(decision) && ["pending", "accepted"].includes(row.status)) row.status = "accepted";
    else if (decision === "decline" && ["pending", "declined"].includes(row.status)) row.status = "declined";
    else if (decision === "deliver" && ["accepted", "delivered"].includes(row.status)) row.status = "delivered";
    else throw invalid("Invalid message decision.");
  }

  function write(table, body, params, prefer, who) {
    const upsert = /resolution=merge-duplicates/.test(prefer);
    const keys = params.get("on_conflict")?.split(",") ?? ["id"];
    return (Array.isArray(body) ? body : [body]).map((input) => {
      const row = { ...(DEFAULTS[table]?.(who) ?? {}), ...input };
      if (!mayWrite(table, who, row)) throw violates(table);
      if (table === "tasks" || table === "pr_bots") {
        const owner = db.projects.find((p) => p.id === row.project_id && p.org_id === row.org_id);
        if (!owner || (owner.deleted_before && (owner.removed_at || (table === "tasks" && Date.parse(row.created_at) <= Date.parse(owner.deleted_before))))) {
          throw denied("This project is unavailable.");
        }
      }
      if (table === "memories") {
        if (row.created_by !== who || !readable.memories(who, row) || row.origin !== "manual" || row.source_task_id !== null)
          throw denied("Publish project memories as yourself without a source task.");
        if (db.memories.some((m) => m.project_id === row.project_id && m.created_by === who && m.name.toLowerCase() === row.name.toLowerCase()))
          throw Object.assign(new Error("Duplicate memory"), { code: "23505", status: 409 });
      }
      if (table === "skills") {
        if (row.created_by !== who || !readable.skills(who, row)) throw Object.assign(new Error("Not your team's project"), { code: "42501" });
        if (db.skills.some((s) => s.project_id === row.project_id && s.name === row.name)) throw Object.assign(new Error("Duplicate skill"), { code: "23505", status: 409 });
      }
      const i = upsert ? db[table].findIndex((r) => keys.every((k) => r[k] === row[k])) : -1;
      if (i < 0) {
        if (table === "messages") attribute(who, row);
        db[table].push(row);
        return row;
      }
      const before = db[table][i];
      if (!mayWrite(table, who, before)) throw violates(table);
      const next = { ...before, ...input, updated_at: now() };
      if (table === "messages") attribute(who, next, before);
      onUpdate(table, before, next);
      db[table][i] = next;
      return db[table][i];
    });
  }

  function remove(table, ids) {
    const gone = new Set(ids);
    db[table] = db[table].filter((r) => !gone.has(r.id));
    if (table === "tasks") remove("task_chats", db.task_chats.filter((c) => gone.has(c.task_id)).map((c) => c.id));
    if (table === "tasks") remove("memories", db.memories.filter((m) => gone.has(m.source_task_id)).map((m) => m.id));
    if (table === "task_chats") remove("messages", db.messages.filter((m) => gone.has(m.chat_id)).map((m) => m.id));
    if (table === "task_chats") db.chat_inbox = db.chat_inbox.filter((r) => !gone.has(r.chat_id));
    if (table === "devices") db.chat_inbox = db.chat_inbox.filter((r) => !gone.has(r.device_id));
  }

  // The ledger predates trials. Existing collaborations start at migration, new ones on their second sender.
  // A null start records a paid team that cannot start a new trial on downgrade.
  function planFor(org) {
    const subscription = db.team_subscriptions.find((s) => s.org_id === org);
    const status = subscription ? subscription.status ?? "active" : "free";
    const paid = status === "active" || status === "manual";
    const used = paid || status === "attention";
    const sent = db.team_sends.filter((m) => m.org_id === org);
    const sharing = sent.some((m) => m.sender_id !== sent[0].sender_id);
    let trial = db.team_trials.find((t) => t.org_id === org);
    if (!trial && (sharing || used)) {
      trial = { org_id: org, started_at: now() };
      db.team_trials.push(trial);
    }
    if (used) trial.started_at = null;
    const end = trial?.started_at && Date.parse(trial.started_at) + 168 * 60 * 60 * 1000;
    const trialEndsAt = end > Date.now() ? new Date(end).toISOString() : null;
    const solo = db.org_members.filter((m) => m.org_id === org).length < 2;
    const freeMessagesLeft = paid || solo || !sharing || trialEndsAt ? null : Math.max(0, 10 - sent.length);
    return { status, trialEndsAt, freeMessagesLeft };
  }
  for (const { id } of db.orgs) planFor(id);

  // The fake never needs a real Vault. Only these RPCs have access to its synthetic values.
  function keysOf(who, org, project, removing = false) {
    if (!member(who, org) || (project && !db.projects.some((p) => p.id === project && p.org_id === org && (removing || !p.removed_at)))) throw denied("No project access.");
    return db.projectKeys.filter((k) => k.org_id === org && (!project || k.project_id === project));
  }

  function changeKey(who, { p_org, p_project, p_name, p_version, p_value }, remove) {
    if (!remove && !sharesOrg(p_org)) throw denied("Team sharing is off for this team. Its owners can turn it on.");
    const existing = keysOf(who, p_org, p_project, remove).find((k) => k.name === p_name);
    if ((existing?.version ?? null) !== p_version || (!existing && remove)) throw Object.assign(new Error("Stale key"), { code: "23505" });
    if (existing) db.projectKeys.splice(db.projectKeys.indexOf(existing), 1);
    if (!remove) db.projectKeys.push({ org_id: p_org, project_id: p_project, name: p_name, value: p_value, version: randomUUID() });
  }

  const RPC = {
    delete_team_project: (who, { p_org, p_project }) => {
      const project = visible("projects", who).find((p) => p.org_id === p_org && p.id === p_project && !p.removed_at);
      if (!project) throw denied("This project is unavailable.");
      remove("tasks", db.tasks.filter((t) => t.project_id === p_project).map((t) => t.id));
      for (const table of ["projectKeys", "pr_bots", "pr_bot_runs", "memories", "skills"]) {
        db[table] = db[table].filter((row) => row.project_id !== p_project);
      }
      const removed = now();
      const { repo } = project;
      db.projects[db.projects.indexOf(project)] = {
        ...DEFAULTS.projects(null), org_id: p_org, repo, name: repo.split("/").at(-1).slice(0, 200), removed_at: removed, deleted_before: removed,
      };
    },
    remove_team_project: (who, { p_org, p_project }) => {
      const project = visible("projects", who).find((p) => p.org_id === p_org && p.id === p_project && !p.removed_at);
      if (!project) throw denied("This project is unavailable.");
      project.removed_at = now();
    },
    // Older clients use owner_id to decide whether editing is available.
    list_project_keys: (who, { p_org }) => keysOf(who, p_org).map(({ project_id, name, version }) => ({ project_id, name, version, owner_id: who })),
    read_project_keys: (who, { p_org, p_project }) => keysOf(who, p_org, p_project).map(({ name, value, version }) => ({ name, value, version })),
    save_project_key: (who, args) => changeKey(who, args, false),
    remove_project_key: (who, args) => changeKey(who, args, true),
    my_orgs: (who) => db.org_members.filter((m) => m.user_id === who).map((m) => ({ id: m.org_id, name: db.orgs.find((o) => o.id === m.org_id)?.name, role: m.role })),
    org_members_of: (who, { org }) => {
      if (!member(who, org)) throw Object.assign(new Error("You’re not in that team."), { code: "42501", status: 403 });
      return db.org_members.filter((m) => m.org_id === org).map((m) => ({ user_id: m.user_id, display_name: people.get(m.user_id)?.display_name ?? null, github_login: people.get(m.user_id)?.github_login ?? null, role: m.role, joined_at: now() }));
    },
    device_seen: (who, args) => void write("devices", { install_id: args.install, user_id: who }, new URLSearchParams("on_conflict=user_id,install_id"), "resolution=merge-duplicates", who),
    send_chat_message: sendChatMessage,
    replace_chat_message: replaceChatMessage,
    revoke_chat_message: revokeChatMessage,
    respond_chat_message: respondChatMessage,
    link_github: (who) => people.get(who)?.github_login ?? null,
    invite_link: (who, { org }) => {
      if (!member(who, org)) throw Object.assign(new Error("You’re not in that team."), { code: "42501", status: 403 });
      if (!sharesOrg(org)) throw denied("Turn on team sharing before inviting anyone.");
      return `invite-${org.slice(-4)}`;
    },
    // As supabase/migrations' team_sharing: its owners turn it on or off, for everyone in it.
    set_team_sharing: (who, { org, sharing }) => {
      if (!switches) throw Object.assign(new Error("Could not find the function public.set_team_sharing"), { code: "PGRST202", status: 404 });
      if (!db.org_members.some((m) => m.org_id === org && m.user_id === who && m.role === "owner")) throw denied("Only the team’s owners can turn team sharing on or off.");
      db.orgs.find((o) => o.id === org).sharing = sharing;
      return sharing;
    },
    // As supabase/migrations' lock_invite: its owners lock or unlock the team's link, kept on the team.
    lock_invite: (who, { org, locked }) => {
      if (!db.org_members.some((m) => m.org_id === org && m.user_id === who && m.role === "owner")) throw denied("Only the team’s owners can lock or unlock its invite link.");
      db.orgs.find((o) => o.id === org).invite_locked = locked;
      return locked;
    },
    team_sync_limit: (who, { org }) => {
      if (!member(who, org)) throw Object.assign(new Error("You’re not in that team."), { code: "42501", status: 403 });
      if (planFor(org).freeMessagesLeft !== 0) return 0;
      return db.org_members.filter((m) => m.org_id === org).length;
    },
    reserve_team_message: (who, { org, message_id }) => {
      if (!message_id?.trim() || message_id.length > 200) throw Object.assign(new Error("Invalid message ID."), { code: "22023", status: 400 });
      const limit = RPC.team_sync_limit(who, { org });
      if (db.team_sends.some((m) => m.org_id === org && m.sender_id === who && m.message_id === message_id)) return 0;
      if (limit) return limit;
      db.team_sends.push({ org_id: org, sender_id: who, message_id });
      planFor(org);
      return 0;
    },
    reserve_team_messages: (who, { org, message_ids }) => {
      if (!Array.isArray(message_ids) || !message_ids.length || message_ids.length > 100 || message_ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 200))
        throw Object.assign(new Error("Expected 1–100 valid message IDs."), { code: "22023", status: 400 });
      let accepted = 0;
      for (const message_id of message_ids) {
        const seats = RPC.reserve_team_message(who, { org, message_id });
        if (seats) return [{ accepted, seats }];
        accepted++;
      }
      return [{ accepted, seats: RPC.team_sync_limit(who, { org }) }];
    },
    // As supabase/migrations' create_team and rename_org: a team made, its maker its owner; renamed by its owners alone.
    create_team: (who, { name }) => {
      if (db.orgs.filter((o) => o.created_by === who).length >= 20) {
        throw Object.assign(new Error("You can create up to 20 teams."), { code: "PT409", status: 409 });
      }
      const team = randomUUID();
      db.orgs.push({ id: team, name: name.trim(), created_by: who, sharing: false });
      db.org_members.push({ org_id: team, user_id: who, role: "owner" });
      return team;
    },
    rename_org: (who, { org, name }) => {
      if (!db.org_members.some((m) => m.org_id === org && m.user_id === who && m.role === "owner")) throw Object.assign(new Error("Only the team’s owners can rename it."), { code: "42501", status: 403 });
      db.orgs.find((o) => o.id === org).name = name.trim();
    },
    // Membership controls access. Shared credentials belong to the project even after the person who saved them leaves.
    leave_org: (who, { org }) => {
      const current = db.org_members.find((m) => m.org_id === org && m.user_id === who);
      if (!current) throw denied("You’re not in that team.");
      if (current.role === "owner" && !db.org_members.some((m) => m.org_id === org && m !== current && m.role === "owner")) {
        throw invalid("You’re the team’s only owner, so you can’t leave it.");
      }
      db.org_members = db.org_members.filter((m) => m !== current);
    },
    remove_member: (who, { org, person }) => {
      if (!db.org_members.some((m) => m.org_id === org && m.user_id === who && m.role === "owner")) throw denied("Only team owners can remove people.");
      if (person === who) throw invalid("You can’t remove yourself. Leave the team instead.");
      db.org_members = db.org_members.filter((m) => m.org_id !== org || m.user_id !== person);
    },
    // As supabase/migrations' delete_org: its owners', not the account's only team; everything of it goes with it.
    delete_org: (who, { org }) => {
      if (!db.org_members.some((m) => m.org_id === org && m.user_id === who && m.role === "owner")) throw Object.assign(new Error("Only the team’s owners can delete it."), { code: "42501", status: 403 });
      if (!db.org_members.some((m) => m.user_id === who && m.org_id !== org)) throw Object.assign(new Error("It’s your only team, so you can’t delete it."), { code: "P0001", status: 400 });
      remove("tasks", db.tasks.filter((t) => t.org_id === org).map((t) => t.id));
      for (const table of ["projects", "projectKeys", "pr_bots", "team_subscriptions", "team_sends", "team_trials"]) db[table] = db[table].filter((r) => r.org_id !== org);
      db.org_members = db.org_members.filter((m) => m.org_id !== org);
      db.orgs = db.orgs.filter((o) => o.id !== org);
    },
    set_task_ranks: (who, { ranks }) => {
      for (const { id, rank } of ranks) {
        const task = visible("tasks", who).find((t) => t.id === id && !t.deleted_at);
        if (task) task.rank = rank;
      }
    },
  };

  /** Who a request's from: its token's subject (the app's session), or no one (its key alone). */
  const subject = (token = "") => {
    try {
      return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()).sub ?? null;
    } catch {
      return null;
    }
  };

  // The website's owner-only billing endpoint. The test decides when Stripe reports an active subscription.
  const billing = { calls: [], requests: [], redirect: null };
  function bill(who, body) {
    const owners = db.org_members.filter((m) => m.user_id === who && m.role === "owner");
    const seats = (id) => db.org_members.filter((m) => m.org_id === id).length;
    const { action, teamId, userId } = body;
    billing.calls.push({ who, ...body });
    if (!who || (action !== "list" && !owners.some((m) => m.org_id === teamId))) return { status: 403, json: { error: "Only owners can manage billing." } };
    if (action === "list") {
      const teams = owners.map(({ org_id: id }) => {
        const requests = billing.requests.filter((r) => r.teamId === id).map(({ userId }) => ({ userId, name: people.get(userId).display_name }));
        return { id, name: db.orgs.find((o) => o.id === id).name, seats: seats(id), ...planFor(id), requests };
      });
      return { status: 200, json: { teams } };
    }
    if (action === "handoff") return { status: 200, json: { url: billing.redirect ?? `https://voideditor.com/billing#handoff=${"a".repeat(43)}` } };
    if (action === "checkout" && seats(teamId) < 2) return { status: 409, json: { error: "Add a teammate before upgrading." } };
    if (action === "checkout" || action === "portal") {
      const host = action === "checkout" ? "checkout" : "billing";
      return { status: 200, json: { url: billing.redirect ?? `https://${host}.stripe.com/${teamId}` } };
    }
    const index = billing.requests.findIndex((r) => r.teamId === teamId && r.userId === userId);
    if (body.seats !== seats(teamId) || index < 0) return { status: 409, json: { error: "Team members changed. Try again." } };
    if (action === "approve") db.org_members.push({ org_id: teamId, user_id: userId, role: "member" });
    billing.requests.splice(index, 1);
    return { status: 200, json: { ok: true } };
  }

  /** The website's comment on a pull request, as Void's GitHub App (apps/site's /api/pr-bot-comment): there only once a check says it's installed (`options.gitHubApp`). */
  const posted = [];
  function prComment(who, { review }) {
    const row = db.pr_bot_reviews.find((r) => r.id === review && r.reviewer === who);
    if (!row?.comment) return { status: 404, json: { error: "No such review.", code: "not_found" } };
    if (!options.gitHubApp) return { status: 409, json: { error: "Void’s GitHub App isn’t installed on this repository.", code: "not_installed" } };
    const before = db.pr_bot_reviews.find((r) => r.bot_id === row.bot_id && r.pr_number === row.pr_number && r.comment_id);
    const id = before?.comment_id ?? 7000 + posted.length;
    posted.push({ id, pr: row.pr_number, body: row.comment });
    Object.assign(row, { comment_id: id, comment_url: `${row.pr_url}#issuecomment-${id}` });
    return { status: 200, json: { id, url: row.comment_url } };
  }

  /** And a review's check on its commit (/api/pr-bot-check): how it stands, by its row, each time it's asked. */
  const checked = [];
  function prCheck(who, { review }) {
    const row = db.pr_bot_reviews.find((r) => r.id === review && r.reviewer === who);
    if (!row) return { status: 404, json: { error: "No such review.", code: "not_found" } };
    if (!options.gitHubApp) return { status: 409, json: { error: "Void’s GitHub App isn’t installed on this repository.", code: "not_installed" } };
    checked.push({ review, sha: row.head_sha, status: row.status, warned: row.warned === true, link: row.comment_url });
    return { status: 200, json: { id: 1 + checked.findIndex((c) => c.review === review) } };
  }

  function answer(req, url, body) {
    const who = subject(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1]);
    if (url.pathname === "/api/billing" && req.method === "POST" && !url.search) return bill(who, body);
    if (url.pathname === "/api/pr-bot-comment" && req.method === "POST") return prComment(who, body);
    if (url.pathname === "/api/pr-bot-check" && req.method === "POST") return prCheck(who, body);
    const prefer = req.headers.prefer ?? "";
    const one = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    const [, kind, name] = /^\/(?:rest\/v1\/(rpc\/)?|auth\/v1\/)([\w/]+)$/.exec(url.pathname) ?? [];
    // Logged in with an email and any password. A session's never renewed here: refused, as one ended elsewhere is.
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") return { status: 200, json: sessionOf([...people.values()].find((p) => p.email === body.email).id) };
    if (url.pathname.startsWith("/auth/v1/")) return { status: 200, json: { id: who, aud: "authenticated", role: "authenticated" } };
    if (kind) {
      if (!RPC[name] || missing.has(name)) throw Object.assign(new Error(`Could not find the function public.${name}`), { code: "PGRST202", status: 404 });
      if (refusing[`rpc/${name}`]) throw Object.assign(new Error(refusing[`rpc/${name}`]), { code: "P0001", status: 400 });
      if (Object.hasOwn(answering, `rpc/${name}`)) return { status: 200, json: answering[`rpc/${name}`] };
      return { status: 200, json: RPC[name](who, body ?? {}) ?? null };
    }
    if (!TABLES.includes(name) || missing.has(name)) throw Object.assign(new Error(`Could not find the table 'public.${name}'`), { code: "PGRST205", status: 404 });
    const reads = req.method === "GET" || req.method === "HEAD";
    if (name === "chat_inbox" && !reads) throw denied("Use the chat message functions.");
    if (name === "profiles" && body && ["teammate_messages", "outgoing_agent_messages"].some((key) => Object.hasOwn(body, key) && !["ask", "immediate"].includes(body[key])))
      throw Object.assign(new Error("Invalid teammate message setting."), { code: "23514", status: 400 });
    if (!switches && name === "orgs" && /\bsharing\b/.test(url.searchParams.get("select") ?? "")) throw Object.assign(new Error("column orgs.sharing does not exist"), { code: "42703", status: 400 });
    const refusal = refusing[reads ? `GET ${name}.${url.searchParams.get("select")}` : name];
    if (refusal) throw Object.assign(new Error(refusal), { code: "P0001", status: 400 });
    let rows;
    if (reads) rows = read(name, url.searchParams, who);
    else if (req.method === "POST") rows = atOnce(name, () => {
      refuseUnshared(name, Array.isArray(body) ? body : [body]);
      return write(name, body, url.searchParams, prefer, who);
    });
    else {
      rows = read(name, url.searchParams, who).filter((row) => mayWrite(name, who, row));
      if (req.method === "PATCH") refuseUnshared(name, rows);
      if (name === "memories") rows = rows.filter((row) => row.created_by === who);
      if (req.method === "PATCH") atOnce(name, () => rows.forEach((row) => {
        if (name === "memories" && body.name && db.memories.some((m) => m.id !== row.id && m.project_id === row.project_id && m.created_by === who && m.name.toLowerCase() === body.name.toLowerCase()))
          throw Object.assign(new Error("Duplicate memory"), { code: "23505", status: 409 });
        if (name === "skills" && body.name && db.skills.some((s) => s.id !== row.id && s.project_id === row.project_id && s.name === body.name))
          throw Object.assign(new Error("Duplicate skill"), { code: "23505", status: 409 });
        const stamped = name === "skills" ? { updated_by: who } : {};
        const updated = name === "memories" || name === "skills" ? { ...body, ...stamped, version: row.version + 1, updated_at: now() } : body;
        onUpdate(name, row, { ...row, ...updated });
        Object.assign(db[name].find((r) => r === row || r.id === row.id) ?? {}, updated);
        Object.assign(row, updated);
      }));
      if (req.method === "DELETE") remove(name, rows.map((r) => r.id));
    }
    if (req.method !== "GET" && !/return=representation/.test(prefer)) return { status: req.method === "POST" ? 201 : 204 };
    const tree = parseSelect(url.searchParams.get("select") ?? "*");
    const shown = rows.map((r) => project(embedded(name, r, tree, who) ?? r, tree));
    if (!one) return { status: 200, json: shown };
    if (shown.length !== 1) throw Object.assign(new Error("JSON object requested, multiple (or no) rows returned"), { code: "PGRST116", status: 406 });
    return { status: 200, json: shown[0] };
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const what = `${req.method} ${url.pathname.replace(/^\/rest\/v1\//, "")}`;
      requests.push(what);
      let reply;
      try {
        if (req.url.length > 16_384) throw Object.assign(new Error("Request-URI Too Large"), { code: "414", status: 414 });
        // Speed checks can delay transcript reads to test what is already available locally.
        if (options.beforeRead && req.method === "GET") await options.beforeRead(url);
        const run = () => answer(req, url, raw ? JSON.parse(raw) : undefined);
        reply = realtime && req.method !== "GET" && req.method !== "HEAD" ? realtime.writing(run) : run();
        // The write and Realtime notification succeeded, but the caller never got the acknowledgement.
        const lost = refusing[`after ${url.pathname.replace(/^\/rest\/v1\//, "")}`];
        if (lost) throw Object.assign(new Error(lost), { code: "", status: 502 });
      } catch (err) {
        reply = { status: err.status ?? 400, json: { code: err.code ?? "PGRST000", message: err.message, details: null, hint: null } };
        refused.push({ what, code: reply.json.code, message: err.message });
      }
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.json === undefined || req.method === "HEAD" ? "" : JSON.stringify(reply.json));
    });
  });
  const realtime = options.realtime ? require("./realtime").fakeRealtime(server, { db, readable, subject }) : null;
  if (!realtime) server.on("upgrade", (_req, socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  /** A session of `id`'s, good for a week; or `expired`, ten minutes ago. */
  function sessionOf(id, expired = false) {
    const exp = Math.floor(Date.now() / 1000) + (expired ? -600 : 7 * 86400);
    const email = people.get(id)?.email ?? "someone@example.com";
    const access_token = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: id, role: "authenticated", aud: "authenticated", exp, email })}.fake`;
    const user = { id, aud: "authenticated", role: "authenticated", email, app_metadata: { provider: "email" }, user_metadata: {}, identities: [], created_at: now() };
    return { access_token, token_type: "bearer", expires_in: 7 * 86400, expires_at: exp, refresh_token: "fake-refresh", user };
  }

  /**
   * The app's data folder, signed in as `id` (its session, as the app keeps it with the checks' encryptor; `expired`, its
   * token run out, as after an hour closed) and past getting started; and (but `sharing: false`) sharing with the teams it's
   * in by then, as an account that shared before Dec 20 does: those teams' switches on (supabase/migrations' team_sharing),
   * and this computer's yes (sharing.json, main/sharing.ts) for a server without them.
   */
  function signIn(dir, id, { sharing = true, expired = false } = {}) {
    const key = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
    fs.writeFileSync(path.join(dir, "account.json"), JSON.stringify({ [key]: Buffer.from(JSON.stringify(sessionOf(id, expired))).toString("base64") }));
    fs.writeFileSync(path.join(dir, "getting-started.json"), JSON.stringify({ connections: true, done: true }));
    if (!sharing) return;
    for (const m of db.org_members.filter((m) => m.user_id === id)) {
      const org = db.orgs.find((o) => o.id === m.org_id);
      if (org) org.sharing = true;
    }
    const file = path.join(dir, "sharing.json");
    const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    kept[id] = { shared: db.org_members.filter((m) => m.user_id === id).map((m) => m.org_id), later: [] };
    fs.writeFileSync(file, JSON.stringify(kept));
  }

  function close() {
    realtime?.close();
    server.close();
  }
  return { url, db, requests, refused, refusing, answering, missing, posted, checked, signIn, billing, realtime, close };
}

module.exports = { fakeCloud };
