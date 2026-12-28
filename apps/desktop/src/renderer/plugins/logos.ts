import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import {
  siAirtable, siAtlassian, siBuildkite, siCircleci, siClerk, siCloudflare, siDatadog, siDigitalocean, siGitlab,
  siAsana, siFigma, siGithub, siNodedotjs, siRobinhood, siYcombinator,
  siGooglechrome, siGrafana, siHuggingface, siLinear, siNeon, siNetlify, siNotion, siPagerduty, siPlanetscale, siPostman,
  siPosthog, siPrisma, siRailway, siResend, siSentry, siStripe, siSupabase, siUpstash, siVercel, siZapier,
} from "simple-icons";
import atomicMail from "../assets/logos/atomic-mail.svg?raw";
import datadogDark from "../assets/logos/datadog-dark.svg?raw";
import exaDark from "../assets/logos/exa-dark.svg?raw";
import exa from "../assets/logos/exa.svg?raw";
import notionDark from "../assets/logos/notion-dark.svg?raw";
import postmanDark from "../assets/logos/postman-dark.svg?raw";
import { themed } from "../ui/logo";

/** Relative luminance, 0 (black) to 1 (white). */
const luminance = (hex: string) =>
  [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const c = parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255;
    return sum + weight * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);

/** A Simple Icons mark (CC0), 24 square, in `fill`; over `under`, where its brand fills what it leaves out. */
const mark = (path: string, fill: string, under = "") => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${under}<path fill="${fill}" d="${path}"/></svg>`;

/**
 * Its brand's own version for dark, where the mark as it's drawn on light isn't it (docs/design.md, Logo): Atlassian's blue
 * for dark (@atlaskit/logo's); Datadog's Bits, white, its logo for dark (its press kit's); Notion's block, white, as its
 * favicon; Postman's astronaut and Zapier's wordmark, white, as Postman's logomark and Zapier's favicon have them.
 */
const DARK: Record<string, string> = {
  atlassian: mark(siAtlassian.path, "#357DE8"),
  datadog: datadogDark,
  notion: notionDark,
  postman: postmanDark,
  zapier: mark(siZapier.path, `#${siZapier.hex}`, '<rect x="1" y="1" width="22" height="22" rx="3" fill="#fff"/>'),
};

/** A bundled logo: its markup, both versions where it has one for dark; `mono` where it's drawn in the text's color. */
export interface BundledLogo {
  markup: string;
  mono: boolean;
}

const bundled = (light: string, dark?: string): BundledLogo => {
  const markup = themed(light, dark);
  return { markup, mono: markup.includes("currentColor") };
};

/**
 * Bundled plugin logos, by slug: Simple Icons' (CC0), a brand color that's near black (it'd vanish on dark) in the
 * text's instead; Atomic Mail’s and Exa’s own logomarks.
 */
export const LOGOS: Record<string, BundledLogo> = {
  ...Object.fromEntries(
    [
      siAirtable, siAtlassian, siBuildkite, siCircleci, siClerk, siCloudflare, siDatadog, siDigitalocean, siGitlab,
      siAsana, siFigma, siGithub, siNodedotjs, siYcombinator,
      siGooglechrome, siGrafana, siHuggingface, siLinear, siNeon, siNetlify, siNotion, siPagerduty, siPlanetscale, siPostman,
      siPosthog, siPrisma, siRailway, siResend, siSentry, siStripe, siSupabase, siUpstash, siVercel, siZapier,
    ].map((icon) => [icon.slug, bundled(mark(icon.path, luminance(icon.hex) < 0.05 ? "currentColor" : `#${icon.hex}`), DARK[icon.slug])]),
  ),
  atomicmail: bundled(atomicMail),
  exa: bundled(exa, exaDark),
  openai: bundled(openai),
  robinhood: bundled(mark(siRobinhood.path, "currentColor"), mark(siRobinhood.path, `#${siRobinhood.hex}`)),
};

const aliases = new Map([
  ["yc", "ycombinator"],
  ["openaideveloperdocs", "openai"],
  ["noderepl", "nodedotjs"],
  ["nodejs", "nodedotjs"],
  ["chromedevtools", "googlechrome"],
]);

/** Config names vary across apps. Match known extensions locally without requesting icons from private endpoints. */
export function importedIcon(name: string): string | null {
  const key = name.toLowerCase().replace(/^mcp[-_]|[-_](?:app|mcp|mcp-server)$/g, "").replace(/[^a-z0-9]/g, "");
  const slug = aliases.get(key) ?? key;
  return Object.hasOwn(LOGOS, slug) ? `logo:${slug}` : null;
}
