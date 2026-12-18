/** The app's code on GitHub. */
const PATH = "andrewpareles/void";
export const REPO = `https://github.com/${PATH}`;

/**
 * The app for each platform and chip, by how its file's name ends in a release, as CI publishes them
 * (.github/workflows/release.yml, by apps/desktop/electron-builder.yml's artifact names): whatever the app's called. A Mac whose
 * chip the browser doesn't say gets the universal app, which runs on both; Windows' one installer puts in the app for the PC's
 * chip, whichever it is.
 */
const ENDINGS = {
  "mac-arm64": "-arm64.dmg",
  "mac-x64": "-x64.dmg",
  mac: "-universal.dmg",
  windows: "-Setup.exe",
  "linux-arm64": "-arm64.AppImage",
  linux: "-x86_64.AppImage",
} as const;

/** The latest release's file for each platform and chip (Void-arm64.dmg, say). */
export type Files = Record<keyof typeof ENDINGS, string>;

/** The files as electron-builder.yml names them now, for when GitHub doesn't say what the latest release's are. */
export const NAMED: Files = {
  "mac-arm64": "Void-arm64.dmg",
  "mac-x64": "Void-x64.dmg",
  mac: "Void-universal.dmg",
  windows: "Void-Setup.exe",
  "linux-arm64": "Void-arm64.AppImage",
  linux: "Void-x86_64.AppImage",
};

/**
 * The latest release's file for each platform and chip, as GitHub's API lists them: fetched on the server, again at most each ten
 * minutes, so Download always names a file the latest release has, whatever it was called when it was made (as when Dispatch
 * became Void); NAMED's if GitHub doesn't say.
 */
export async function latestFiles(): Promise<Files> {
  try {
    const response = await fetch(`https://api.github.com/repos/${PATH}/releases/latest`, { headers: { accept: "application/vnd.github+json" }, next: { revalidate: 600 } });
    if (!response.ok) return NAMED;
    const { assets } = (await response.json()) as { assets?: { name?: unknown }[] };
    const names = (assets ?? []).map((asset) => asset.name).filter((name): name is string => typeof name === "string");
    const files = { ...NAMED };
    for (const key of Object.keys(ENDINGS) as (keyof Files)[]) {
      const name = names.find((n) => n.endsWith(ENDINGS[key]));
      if (name) files[key] = name;
    }
    return files;
  } catch {
    return NAMED;
  }
}

/** The repositories the GitHub buttons count the stars of, together: Void the editor's, and the app's. */
const STARRED = ["voideditor/void", PATH];

/**
 * The stars of STARRED together, as GitHub's API says, for the GitHub buttons: fetched on the server as the page is built and
 * again at most each hour after, so a page has them from its first paint; null if GitHub didn't say for one of them (its API
 * takes 60 asks an hour from an address without a token), and the buttons show none.
 */
export async function gitHubStars(): Promise<number | null> {
  const counts = await Promise.all(
    STARRED.map(async (repo) => {
      try {
        const response = await fetch(`https://api.github.com/repos/${repo}`, { headers: { accept: "application/vnd.github+json" }, next: { revalidate: 3600 } });
        if (!response.ok) return null;
        const { stargazers_count: count } = (await response.json()) as { stargazers_count?: unknown };
        return typeof count === "number" ? count : null;
      } catch {
        return null;
      }
    }),
  );
  let total = 0;
  for (const count of counts) {
    if (count === null) return null;
    total += count;
  }
  return total;
}

/** Stars as GitHub writes them: 999, then 1k, 28.7k. */
export const formatStars = (stars: number) => (stars < 1000 ? String(stars) : `${(stars / 1000).toFixed(1).replace(/\.0$/, "")}k`);
