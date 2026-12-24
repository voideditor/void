import react from "@vitejs/plugin-react";
import { readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

/**
 * An earlier build's chunks, kept a day: an app still open on it loads some only when they're first used (the changes'
 * highlighter, the terminal), and they'd be gone once the renderer's built again under it. Older ones not in this build go.
 */
function keepEarlierChunks(): Plugin {
  const day = 24 * 60 * 60 * 1000;
  return {
    name: "keep-earlier-chunks",
    apply: "build",
    writeBundle({ dir }, bundle) {
      if (!dir) return;
      const assets = join(dir, "assets");
      for (const name of readdirSync(assets)) {
        const file = join(assets, name);
        if (!(`assets/${name}` in bundle) && Date.now() - statSync(file).mtimeMs > day) rmSync(file);
      }
    },
  };
}

// Builds the renderer only; tsc compiles the main and preload processes.
//
// A static import added or taken out can split the startup chunk in new places, and so put a screen's styles ahead of tokens.css
// and ui.css, which then win over it. After one, compare dist/renderer/index.html's stylesheet links, in order, with before.
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [react(), keepEarlierChunks()],
  // The diff worker's languages load as they're needed, each a chunk of its own, as the page's do.
  worker: { format: "es" },
  build: {
    outDir: "../../dist/renderer",
    // Not emptied: an app still open on the last build keeps its chunks (keepEarlierChunks).
    emptyOutDir: false,
    // The app loads from disk, not over a network. The startup chunk (React, Radix, TanStack
    // Query, dnd-kit, the split view) is about 520 kB; the chat view with the AI SDK, and the
    // terminal with xterm.js, are separate chunks that load on first use.
    chunkSizeWarningLimit: 600,
    // For e2e/freeze.js: maps beside the chunks, unlinked from them (the app loads nothing more), naming the functions its
    // profiles' time went to.
    sourcemap: process.env.VOID_SOURCEMAP ? "hidden" : false,
  },
});
