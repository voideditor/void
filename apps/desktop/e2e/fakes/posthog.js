// A stand-in for PostHog: every batch it's sent (`bodies`), its events kept in order (`events`). Listen on `server`, and launch
// with VOID_ANALYTICS=1 and VOID_ANALYTICS_HOST at it.
const http = require("node:http");
const zlib = require("node:zlib");

function fakePostHog() {
  const events = [];
  const bodies = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = Buffer.concat(chunks);
      const encoding = `${req.headers["content-encoding"] ?? ""}`;
      if (encoding.includes("gzip")) body = zlib.gunzipSync(body);
      else if (encoding.includes("deflate")) body = zlib.inflateSync(body);
      const text = body.toString("utf8");
      bodies.push({ url: req.url, text, token: `${req.headers.authorization ?? ""}`.replace(/^Bearer /, "") });
      try {
        const parsed = JSON.parse(text);
        for (const e of parsed.batch ?? [parsed]) events.push(e);
      } catch {}
      // As PostHog's capture API answers: each event's result, by its ID; none listed, all taken.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ results: {} }));
    });
  });
  return { events, bodies, server };
}

module.exports = { fakePostHog };
