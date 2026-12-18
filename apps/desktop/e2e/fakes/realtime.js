// The subset of Phoenix v2 used by Supabase's postgres_changes. The app uses the real SDK.
const { wsServer } = require("playwright-core/lib/utilsBundle");

function fakeRealtime(server, { db, readable, subject }) {
  const sockets = new wsServer({ server, path: "/realtime/v1/websocket" });
  const sessions = new Map();
  const deliveries = [];
  let nextId = 1;

  sockets.on("connection", (socket) => {
    const channels = new Map();
    sessions.set(socket, channels);
    socket.on("close", () => sessions.delete(socket));
    socket.on("error", () => socket.terminate());
    socket.on("message", (raw) => {
      const [join, ref, topic, event, payload] = JSON.parse(raw.toString());
      const response = {};
      if (event === "phx_join") {
        // The SDK matches the subscriptions in order, then dispatches events by their server IDs.
        const filters = (payload.config.postgres_changes ?? []).map((filter) => ({ ...filter, id: nextId++ }));
        channels.set(topic, { join, who: subject(payload.access_token), filters });
        response.postgres_changes = filters;
      }
      if (event === "access_token" && channels.has(topic)) channels.get(topic).who = subject(payload.access_token);
      if (event === "phx_leave") channels.delete(topic);
      if (ref) socket.send(JSON.stringify([join, ref, topic, "phx_reply", { status: "ok", response }]));
    });
  });

  function joined(who, table, filter) {
    for (const channels of sessions.values()) {
      for (const channel of channels.values()) {
        if (channel.who === who && channel.filters.some((f) => f.table === table && (!filter || f.filter === filter))) return true;
      }
    }
    return false;
  }

  function publish(table, event, row) {
    const matches = (f) => {
      if (f.table !== table || f.schema !== "public" || (f.event !== "*" && f.event !== event)) return false;
      if (!f.filter) return true;
      if (event === "DELETE") return false; // Only the primary key, never the parent filter column.
      const match = /^(\w+)=eq\.(.+)$/.exec(f.filter);
      return match && String(row[match[1]]) === match[2];
    };
    for (const [socket, channels] of sessions) {
      if (socket.readyState !== socket.OPEN) continue;
      for (const [topic, { join, who, filters }] of channels) {
        const ids = filters.filter(matches).map((f) => f.id);
        if (!ids.length || !who || !readable[table](who, row)) continue;
        const data = {
          schema: "public", table, type: event, commit_timestamp: new Date().toISOString(), columns: [], errors: null,
          record: event === "DELETE" ? null : row, old_record: event === "INSERT" ? null : { id: row.id },
        };
        socket.send(JSON.stringify([join, null, topic, "postgres_changes", { ids, data }]));
        deliveries.push({ who, topic, table, event, id: row.id });
      }
    }
  }

  // Only publish changes after a successful REST request, including an RPC's writes. Snapshots are
  // cheap for these small fixtures and catch cascading changes without instrumenting each writer.
  function writing(commit) {
    const tables = ["tasks", "task_chats", "messages", "chat_inbox"];
    const before = tables.map((name) => new Map(db[name].map((row) => [row.id, { ...row }])));
    const result = commit();
    tables.forEach((name, i) => {
      const previous = before[i];
      for (const row of db[name]) {
        const old = previous.get(row.id);
        if (!old) publish(name, "INSERT", row);
        else if (JSON.stringify(old) !== JSON.stringify(row)) publish(name, "UPDATE", row);
        previous.delete(row.id);
      }
      for (const row of previous.values()) publish(name, "DELETE", row);
    });
    return result;
  }

  function disconnect() {
    for (const socket of sockets.clients) socket.terminate();
  }

  function close() {
    disconnect();
    sockets.close();
  }
  return { joined, deliveries, writing, disconnect, close };
}

module.exports = { fakeRealtime };
