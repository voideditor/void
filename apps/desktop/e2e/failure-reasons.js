// Why a reply failed, as usage data has it (src/main/failureReason.ts), from providers' and agents' own errors: the reason and
// the HTTP status, never the error's words. Run after building. Usage: node e2e/failure-reasons.js
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { failureOf } = require("../dist/main/failureReason");

/** As the AI SDK has a provider's answer: its message, status and body; `tries`, wrapped as its last try's. */
const api = (message, statusCode, responseBody = "") => Object.assign(new Error(message), { statusCode, responseBody });
const tries = (lastError) => Object.assign(new Error(`Failed after 3 attempts. Last error: ${lastError.message}`), { lastError });
const QUOTA = "You exceeded your current quota, please check your plan and billing details.";

const SAID = [
  ["OpenAI, no credits", api(`${QUOTA} For more information on this error, read the docs.`, 429, '{"error":{"code":"insufficient_quota"}}'), "no_credits", 429],
  ["OpenAI, no credits, tried again", tries(api(QUOTA, 429, '{"error":{"code":"insufficient_quota"}}')), "no_credits", 429],
  ["Gemini, its limit a minute, in the same words", api(`${QUOTA}\n* Quota exceeded for metric: generate_content_free_tier_requests, limit: 5\nPlease retry in 33.1s.`, 429), "rate_limited", 429],
  ["Groq, its limit a minute, said as a size", api("Request too large for model `m` on tokens per minute (TPM): Limit 8000, Requested 12000", 413), "rate_limited", 413],
  ["OpenAI, a wrong key", api("Incorrect API key provided: sk-abc.", 401), "not_signed_in", 401],
  ["OpenAI, a country it's not in", api("Country, region, or territory not supported", 403, "unsupported_country_region_territory"), "region", 403],
  ["OpenAI, an organization not verified", api("Your organization must be verified to use the model `gpt-6.3-astra`.", 404), "no_model", 404],
  ["Anthropic, no credits", api("Your credit balance is too low to access the Anthropic API.", 400), "no_credits", 400],
  ["a chat too long", api("prompt is too long: 210000 tokens > 200000 maximum", 400), "too_long", 400],
  ["a status alone", api("Something went wrong", 503), "overloaded", 503],
  ["a refusal of what was sent", api("messages.3: unexpected value", 400), "bad_request", 400],
  ["no provider", "Add a provider in Settings to get replies.", "no_provider"],
  ["a provider gone", "Its provider isn't connected. Connect it in Settings.", "provider_lost"],
  ["a provider lost, by its name", "OpenRouter isn't connected. Connect it in Settings.", "provider_lost"],
  ["Claude Code, signed out", "Claude Code isn't signed in. Sign in again in Settings › Providers. (Not logged in · Please run /login)", "not_signed_in"],
  ["Claude Code, its plan's limit", "You've hit your session limit · resets 3pm", "plan_limit"],
  ["Claude Code, refused", "API Error: 403 Request not allowed", "not_allowed", 403],
  ["Claude Code, overloaded", "API Error: 529 Overloaded", "overloaded", 529],
  ["Claude Code, ended early", "Claude Code process exited with code 1", "crashed"],
  ["Codex, signed out", "Codex: unexpected status 401 Unauthorized", "not_signed_in", 401],
  ["Codex, its plan's limit", "You've hit your usage limit. Upgrade to Plus.", "plan_limit"],
  ["Ollama, not running", "Failed after 3 attempts. Last error: Cannot connect to API: connect ECONNREFUSED 127.0.0.1:11434", "unreachable"],
  ["nothing said", "The reply came back empty.", "empty"],
  ["declined", "The model declined to answer.", "declined"],
  ["anything else", "The mock request failed.", "other"],
];
for (const [what, error, reason, status] of SAID) {
  test(what, () => assert.deepEqual(failureOf(error), { reason, ...(status && { status }) }));
}

test("none of the error's words", () => {
  const { reason, ...rest } = failureOf(api("No such model: /Users/someone/secret-model", 404, "someone@example.com"));
  assert.match(reason, /^[a-z_]+$/);
  assert.deepEqual(rest, { status: 404 });
});
