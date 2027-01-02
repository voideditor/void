import { PROVIDER_WANTED, saysReconnect, signedOut } from "../shared/settingsWords";
import { errorWords, isOverflow } from "./compaction";

/**
 * Why a reply failed, for usage data (analytics.ts): one of these, and the HTTP status its provider answered with, where it
 * did. Never the error's own words, which can have the user's in them (a path, an address, a model they named).
 */
export type FailureReason =
  | "no_provider" // none connected
  | "provider_lost" // connected once, and not there now
  | "not_signed_in" // signed out, or a key that's refused
  | "region" // not offered where they are
  | "plan_limit" // a plan's limit reached (Claude's 5-hour one), till it resets
  | "rate_limited" // too much at once
  | "no_credits" // nothing left to pay with
  | "too_long" // more than the model reads
  | "no_model" // no such model, or not for this account
  | "not_allowed" // refused to this account
  | "overloaded" // the provider's own trouble
  | "offline" // no internet
  | "unreachable" // no answer: not running, a proxy, a certificate
  | "timed_out"
  | "crashed" // an agent's program didn't start, or ended early
  | "declined" // the model wouldn't answer
  | "empty" // it said nothing
  | "bad_request" // the provider couldn't take what was sent
  | "other";
export type Failure = { reason: FailureReason; status?: number };

/**
 * What each says, the more certain first: Gemini calls its per-minute limit a quota, in the words OpenAI has for an account with no
 * credits, so what says to wait is a rate limit before what says quota is no credits.
 */
const WORDS: [RegExp, FailureReason][] = [
  [/country, region|unsupported_country|not available in your (?:country|region|location)|user location is not supported/i, "region"],
  [/hit your (?:\w+ )?limit|usage limit|(?:5-hour|weekly|session) limit|limit reached/i, "plan_limit"],
  [/credit balance|insufficient[_ ](?:quota|balance|credits?|funds)|payment required|out of credits|billing_hard_limit/i, "no_credits"],
  [/rate.?limit|too many requests|per (?:minute|day)|retry in \d|resource.?exhausted/i, "rate_limited"],
  [/exceeded your current quota|add (?:more )?credits|billing/i, "no_credits"],
  [/isn't signed in|not logged in|\/login\b|sign in again|(?:invalid|incorrect|missing|expired|no)\b.{0,20}\b(?:api.?key|token|credentials?)|api.?key.{0,20}(?:invalid|incorrect|not valid|expired)|unauthori[sz]ed|authenticat/i, "not_signed_in"],
  [/model\b.{0,120}(?:not found|not exist|not supported|not available|no access|have access)|no such model|model_not_found|must be verified/i, "no_model"],
  [/overloaded|service unavailable|internal server error|bad gateway|high demand|at capacity/i, "overloaded"],
  [/\bE(?:CONNREFUSED|NOTFOUND|CONNRESET|AI_AGAIN|HOSTUNREACH|PROTO)\b|cannot connect|couldn't connect|connection (?:error|refused|reset)|fetch failed|network error|socket hang up|certificate|isn't running/i, "unreachable"],
  [/timed? ?out|ETIMEDOUT|took too long/i, "timed_out"],
  [/isn't on this computer|couldn't start|exited with|exit code|terminated by signal|process (?:exited|ended|closed)|ENOENT|EACCES|EPERM|spawn /i, "crashed"],
  [/declined to answer/i, "declined"],
  [/came back empty/i, "empty"],
  [/forbidden|permission|not allowed|does not have access/i, "not_allowed"],
];

const STATUS: Partial<Record<number, FailureReason>> = { 400: "bad_request", 401: "not_signed_in", 402: "no_credits", 403: "not_allowed", 404: "no_model", 408: "timed_out", 413: "too_long", 422: "bad_request", 429: "rate_limited" };
const SERVERS_OWN = 500;

const byStatus = (status: number): FailureReason => STATUS[status] ?? (status >= SERVERS_OWN ? "overloaded" : "other");

/** The error itself, out of the AI SDK's own around it (its last try's). */
const inside = (error: unknown): unknown => (error instanceof Error && "lastError" in error && error.lastError instanceof Error ? error.lastError : error);

/** The status its provider answered with: the AI SDK's error's, or as an agent says it ("API Error: 403 …", "status 401"). */
function statusOf(error: unknown, words: string): number | undefined {
  if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number") return error.statusCode;
  const said = /\b(?:API Error:?|status(?: code)?:?|HTTP)\s*([45]\d\d)\b/i.exec(words)?.[1];
  return said ? Number(said) : undefined;
}

/** Why it failed: from the error, where there is one, and else the words the chat says it in. */
export function failureOf(error: unknown): Failure {
  const cause = inside(error);
  const words = errorWords(cause);
  const status = statusOf(cause, words);
  const known = (): FailureReason => {
    if (words.includes(PROVIDER_WANTED.toReply)) return "no_provider";
    if (words.includes(PROVIDER_WANTED.notConnected) || words.includes(PROVIDER_WANTED.keyUnread) || saysReconnect(words)) return "provider_lost";
    if (signedOut(words)) return "not_signed_in";
    // Groq says its limit a minute as a size ("Request too large … tokens per minute").
    if (/tokens per (?:minute|day)/i.test(words)) return "rate_limited";
    if (isOverflow(cause)) return "too_long";
    return WORDS.find(([says]) => says.test(words))?.[1] ?? (status === undefined ? "other" : byStatus(status));
  };
  return { reason: known(), ...(status !== undefined && { status }) };
}
