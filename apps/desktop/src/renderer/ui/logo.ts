/** An SVG without its <title>, which the browser would show as a native tooltip on hover. */
export const untitled = (svg: string) => svg.replace(/<title>[^<]*<\/title>/g, "");

/**
 * A logo's markup, untitled (docs/design.md, Logo): with its brand's own version for dark, both, each shown only in its
 * theme (`.logo-light`, `.logo-dark`); else the one, for both.
 */
export function themed(light: string, dark?: string): string {
  if (dark === undefined) return untitled(light);
  const shown = (svg: string, theme: "light" | "dark") => untitled(svg).trim().replace("<svg", `<svg class="logo-${theme}"`);
  return shown(light, "light") + shown(dark, "dark");
}
