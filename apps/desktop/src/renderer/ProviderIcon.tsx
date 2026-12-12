import anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg?raw";
import antigravity from "@lobehub/icons-static-svg/icons/antigravity.svg?raw";
import azure from "@lobehub/icons-static-svg/icons/azure.svg?raw";
import bedrock from "@lobehub/icons-static-svg/icons/bedrock.svg?raw";
import claude from "@lobehub/icons-static-svg/icons/claude.svg?raw";
import cloudflare from "@lobehub/icons-static-svg/icons/cloudflare.svg?raw";
import codex from "@lobehub/icons-static-svg/icons/codex.svg?raw";
import cohere from "@lobehub/icons-static-svg/icons/cohere.svg?raw";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import deepseek from "@lobehub/icons-static-svg/icons/deepseek.svg?raw";
import fireworks from "@lobehub/icons-static-svg/icons/fireworks.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/gemini.svg?raw";
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg?raw";
import groq from "@lobehub/icons-static-svg/icons/groq.svg?raw";
import lmstudio from "@lobehub/icons-static-svg/icons/lmstudio.svg?raw";
import mistral from "@lobehub/icons-static-svg/icons/mistral.svg?raw";
import ollama from "@lobehub/icons-static-svg/icons/ollama.svg?raw";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw";
import openrouter from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";
import perplexity from "@lobehub/icons-static-svg/icons/perplexity.svg?raw";
import together from "@lobehub/icons-static-svg/icons/together.svg?raw";
import vertex from "@lobehub/icons-static-svg/icons/vertexai.svg?raw";
import xai from "@lobehub/icons-static-svg/icons/xai.svg?raw";
import type { ProviderStatus } from "../shared/types";

/** Each provider's logo (Lobe Icons, MIT, in the text's color), by its ID (models.dev's, an agent's) or the start of it. */
const ICONS: Record<string, string> = {
  anthropic,
  antigravity,
  azure,
  "amazon-bedrock": bedrock,
  "claude-code": claude,
  cloudflare,
  codex,
  cohere,
  cursor,
  deepseek,
  "fireworks-ai": fireworks,
  "github-copilot": copilot,
  google: gemini,
  "google-vertex": vertex,
  groq,
  lmstudio,
  mistral,
  ollama,
  openai,
  opencode,
  openrouter,
  perplexity,
  togetherai: together,
  xai,
};

/** Longest first, so "google-vertex-anthropic" is Vertex's, not Google's. */
const PREFIXES = Object.keys(ICONS).sort((a, b) => b.length - a.length);

/** A provider's logo, 14 square; one with none known, its name's first letter on a square. */
export function ProviderIcon({ provider }: { provider: ProviderStatus }) {
  const known = PREFIXES.find((id) => provider.id === id || provider.id.startsWith(`${id}-`));
  if (!known) {
    return (
      <span className="provider-icon provider-letter" aria-hidden>
        {provider.name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return <span className="provider-icon" aria-hidden dangerouslySetInnerHTML={{ __html: ICONS[known] ?? "" }} />;
}
