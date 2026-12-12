import {
  siAirtable, siAtlassian, siBuildkite, siCircleci, siClerk, siCloudflare, siDatadog, siDigitalocean, siGitlab,
  siGooglechrome, siGrafana, siHuggingface, siLinear, siNeon, siNetlify, siNotion, siPagerduty, siPlanetscale, siPostman,
  siPosthog, siPrisma, siRailway, siResend, siSentry, siStripe, siSupabase, siUpstash, siVercel, siZapier,
} from "simple-icons";

/** Relative luminance, 0 (black) to 1 (white). */
const luminance = (hex: string) =>
  [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const c = parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255;
    return sum + weight * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);

/** The curated plugins' logos, from Simple Icons (CC0); a brand color that's near black would vanish on dark: drawn in --text instead. */
export const LOGOS: Record<string, { path: string; color: string | null }> = Object.fromEntries(
  [
    siAirtable, siAtlassian, siBuildkite, siCircleci, siClerk, siCloudflare, siDatadog, siDigitalocean, siGitlab,
    siGooglechrome, siGrafana, siHuggingface, siLinear, siNeon, siNetlify, siNotion, siPagerduty, siPlanetscale, siPostman,
    siPosthog, siPrisma, siRailway, siResend, siSentry, siStripe, siSupabase, siUpstash, siVercel, siZapier,
  ].map((icon) => [icon.slug, { path: icon.path, color: luminance(icon.hex) < 0.05 ? null : `#${icon.hex}` }]),
);
