// Inspect the SDKs' outgoing requests without sending them. After building, run node e2e/provider-attribution.js.
const assert = require("node:assert/strict");
/** @type {typeof import("../src/main/providers/connections")} */
const { custom, kindOf, make } = require("../dist/main/providers/connections");

const models = { test: { name: "Test" } };
const router = { id: "openrouter", name: "OpenRouter", api: "https://openrouter.ai/api/v1", npm: "@openrouter/ai-sdk-provider", env: ["OPENROUTER_API_KEY"], models };
const gateway = { id: "vercel", name: "Vercel AI Gateway", npm: "@ai-sdk/gateway", env: ["AI_GATEWAY_API_KEY"], models };
const cohere = { id: "cohere", name: "Cohere", npm: "@ai-sdk/cohere", env: ["COHERE_API_KEY"], models };
const routerHeaders = { "x-openrouter-title": "Void", "http-referer": "https://voideditor.com" };
const gatewayHeaders = { "x-title": "Void", "http-referer": "https://voideditor.com" };
const cohereHeaders = { "x-client-name": "Void" };
const attribution = new Set(Object.keys({ ...routerHeaders, ...gatewayHeaders, ...cohereHeaders }));
/** @param {string} baseURL */
const compatible = (baseURL) => custom("custom", { baseURL, models: "test" }, async () => "mock");
/** @type {Parameters<import("../src/main/providers/connections").ProviderModel["doGenerate"]>[0]} */
const input = { prompt: [{ role: "user", content: [{ type: "text", text: "hello" }] }] };

/** @param {ReturnType<typeof custom>} connection @param {Record<string, string>} expected */
async function check(connection, expected) {
  assert(connection && "settings" in connection);
  const [entry] = connection.models;
  assert(entry);
  const seen = [];
  /** @type {typeof globalThis.fetch} */
  const fetch = async (_url, init) => {
    seen.push(Object.fromEntries([...new Headers(init?.headers)].filter(([name]) => attribution.has(name))));
    return new Response(null, { status: 400 });
  };
  const settings = { ...(await connection.settings(entry)), fetch };
  const model = await make({ ...connection, settings: async () => settings }, entry);
  await assert.rejects(async () => model.doGenerate(input));
  await assert.rejects(async () => model.doStream(input));
  assert.deepEqual(seen, [expected, expected], connection.status.how);
  console.log("ok  ", connection.status.how);
}

(async () => {
  await check(kindOf(router.id).env(router, { OPENROUTER_API_KEY: "mock" }), routerHeaders);
  await check(kindOf(router.id).saved(router, { method: "key", settings: {}, hint: () => "mock", secret: async () => "mock" }, {}), routerHeaders);
  await check(compatible(router.api), routerHeaders);
  await check(compatible("https://eu.openrouter.ai/api/v1/"), routerHeaders);
  await check(kindOf(gateway.id).env(gateway, { AI_GATEWAY_API_KEY: "mock" }), gatewayHeaders);
  await check(compatible("https://ai-gateway.vercel.sh/v1"), gatewayHeaders);
  await check(kindOf(cohere.id).env(cohere, { COHERE_API_KEY: "mock" }), cohereHeaders);
  await check(compatible("https://api.cohere.ai/compatibility/v1"), cohereHeaders);
  await check(compatible("https://api.cohere.com/compatibility/v1"), cohereHeaders);
  await check(compatible("https://api.cohere.com.example.com/compatibility/v1"), {});
  await check(compatible("https://openrouter.ai.example.com/api/v1"), {});
  await check(compatible("https://ai-gateway.vercel.sh.example.com/v1"), {});
  await check(compatible("http://localhost:8080/v1"), {});
})().catch((/** @type {unknown} */ error) => {
  console.error(error);
  process.exitCode = 1;
});
