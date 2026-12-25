import alibaba from "@lobehub/icons-static-svg/icons/alibaba.svg?raw";
import amp from "@lobehub/icons-static-svg/icons/amp.svg?raw";
import anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg?raw";
import antigravity from "@lobehub/icons-static-svg/icons/antigravity.svg?raw";
import azure from "@lobehub/icons-static-svg/icons/azure.svg?raw";
import baseten from "@lobehub/icons-static-svg/icons/baseten.svg?raw";
import bedrock from "@lobehub/icons-static-svg/icons/bedrock.svg?raw";
import cerebras from "@lobehub/icons-static-svg/icons/cerebras.svg?raw";
import claude from "@lobehub/icons-static-svg/icons/claude.svg?raw";
import cline from "@lobehub/icons-static-svg/icons/cline.svg?raw";
import cloudflare from "@lobehub/icons-static-svg/icons/cloudflare.svg?raw";
import codebuddy from "@lobehub/icons-static-svg/icons/codebuddy.svg?raw";
import codex from "@lobehub/icons-static-svg/icons/codex.svg?raw";
import cohere from "@lobehub/icons-static-svg/icons/cohere.svg?raw";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import deepinfra from "@lobehub/icons-static-svg/icons/deepinfra.svg?raw";
import deepseek from "@lobehub/icons-static-svg/icons/deepseek.svg?raw";
import devin from "@lobehub/icons-static-svg/icons/devin.svg?raw";
import fireworks from "@lobehub/icons-static-svg/icons/fireworks.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/gemini.svg?raw";
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg?raw";
import goose from "@lobehub/icons-static-svg/icons/goose.svg?raw";
import grok from "@lobehub/icons-static-svg/icons/grok.svg?raw";
import groq from "@lobehub/icons-static-svg/icons/groq.svg?raw";
import huggingface from "@lobehub/icons-static-svg/icons/huggingface.svg?raw";
import junie from "@lobehub/icons-static-svg/icons/junie.svg?raw";
import kilo from "@lobehub/icons-static-svg/icons/kilocode.svg?raw";
import kimi from "@lobehub/icons-static-svg/icons/kimi.svg?raw";
import kiro from "@lobehub/icons-static-svg/icons/kiro.svg?raw";
import lmstudio from "@lobehub/icons-static-svg/icons/lmstudio.svg?raw";
import minimax from "@lobehub/icons-static-svg/icons/minimax.svg?raw";
import mistral from "@lobehub/icons-static-svg/icons/mistral.svg?raw";
import moonshot from "@lobehub/icons-static-svg/icons/moonshot.svg?raw";
import hermes from "@lobehub/icons-static-svg/icons/nousresearch.svg?raw";
import nvidia from "@lobehub/icons-static-svg/icons/nvidia.svg?raw";
import ollama from "@lobehub/icons-static-svg/icons/ollama.svg?raw";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw";
import openhands from "@lobehub/icons-static-svg/icons/openhands.svg?raw";
import openrouter from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";
import perplexity from "@lobehub/icons-static-svg/icons/perplexity.svg?raw";
import poolside from "@lobehub/icons-static-svg/icons/poolside.svg?raw";
import qoder from "@lobehub/icons-static-svg/icons/qoder.svg?raw";
import qwen from "@lobehub/icons-static-svg/icons/qwen.svg?raw";
import snowflake from "@lobehub/icons-static-svg/icons/snowflake.svg?raw";
import together from "@lobehub/icons-static-svg/icons/together.svg?raw";
import vercel from "@lobehub/icons-static-svg/icons/vercel.svg?raw";
import vertex from "@lobehub/icons-static-svg/icons/vertexai.svg?raw";
import xai from "@lobehub/icons-static-svg/icons/xai.svg?raw";
import zhipu from "@lobehub/icons-static-svg/icons/zhipu.svg?raw";
import { siGitlab } from "simple-icons";
import { baseProvider } from "../shared/providers";
import type { ProviderStatus } from "../shared/types";
import huggingfaceDark from "./assets/logos/huggingface-dark.svg?raw";
import { themed } from "./ui/logo";

/** A Simple Icons logo (CC0), drawn as Lobe Icons' are: 24 square, in the text's color. */
const simple = (path: string) => `<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`;

/**
 * Each provider's logo (Lobe Icons, MIT; GitLab's from Simple Icons), in the text's color, by its ID or the start of it:
 * models.dev's providers', and the coding agents' (claude-code, codex, the ACP agents'). None for an agent whose logo
 * neither has, nor for Pi (theirs is another Pi's).
 */
const ICONS: Record<string, string> = {
  alibaba,
  "amazon-bedrock": bedrock,
  "amp-cli": amp,
  anthropic,
  antigravity,
  azure,
  baseten,
  cerebras,
  "claude-code": claude,
  cline,
  cloudflare,
  codebuddy,
  codex,
  cohere,
  "copilot-cli": copilot,
  "cortex-code": snowflake,
  cursor,
  deepinfra,
  deepseek,
  devin,
  "fireworks-ai": fireworks,
  "gemini-cli": gemini,
  "github-copilot": copilot,
  "gitlab-duo": simple(siGitlab.path),
  google: gemini,
  "google-vertex": vertex,
  goose,
  "grok-cli": grok,
  groq,
  hermes,
  huggingface,
  junie,
  "kilo-cli": kilo,
  "kimi-cli": kimi,
  "kiro-cli": kiro,
  lmstudio,
  minimax,
  mistral,
  moonshotai: moonshot,
  nvidia,
  ollama,
  openai,
  opencode,
  openhands,
  openrouter,
  perplexity,
  "poolside-cli": poolside,
  "qoder-cli": qoder,
  "qwen-code": qwen,
  togetherai: together,
  vercel,
  xai,
  zhipuai: zhipu,
};

/** Hermes's girl as Nous Research's seal for dark has her: in the page's color, on a disc in the icon's, it cutting her off below. */
const onDisc = (svg: string) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><clipPath id="hermes-disc"><circle cx="12" cy="12" r="12"/></clipPath><circle cx="12" cy="12" r="12" fill="currentColor"/><g class="logo-ink" fill-rule="evenodd" clip-path="url(#hermes-disc)"><g transform="translate(1.2 2.4) scale(.9)">${svg.trim().replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g></g></svg>`;

/**
 * Its brand's own version for dark, where the mark in the text's color isn't it (docs/design.md, Logo), which reads as its
 * negative there: Hermes's girl on Nous Research's disc, as its seal for dark has her; Hugging Face's monochrome logo
 * (huggingface.co/brand), its face filled.
 */
const DARK: Record<string, string> = { hermes: onDisc(hermes), huggingface: huggingfaceDark };

/** Longest first, so "google-vertex-anthropic" is Vertex's, not Google's. */
const PREFIXES = Object.keys(ICONS).sort((a, b) => b.length - a.length);
const MARKUP = Object.fromEntries(Object.entries(ICONS).map(([id, svg]) => [id, themed(svg, DARK[id])]));

/** A provider's logo, 14 square, its own for dark where it has one; one with none known, its name's first letter on a square. */
export function ProviderIcon({ provider }: { provider: Pick<ProviderStatus, "id" | "name"> }) {
  const base = baseProvider(provider.id);
  const known = PREFIXES.find((id) => base === id || base.startsWith(`${id}-`));
  if (!known) {
    return (
      <span className="provider-icon provider-letter" aria-hidden>
        {provider.name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return <span className="provider-icon" aria-hidden dangerouslySetInnerHTML={{ __html: MARKUP[known] ?? "" }} />;
}
