import { z } from "zod";
import { withCommitCredit } from "../commitCredit";
import { makePreview, PREVIEW_WAIT_S, type PreviewSource } from "../previews";
import { commandShellName } from "../shellEnv";
import { approve, approveOutside, located, tool, type ToolContext } from "./context";

/** How a command reads PORT, in the shell that runs it. */
const PORT = commandShellName === "PowerShell" ? "$env:PORT" : "$PORT";

/** Previews of the agent's work, which the user opens from their links (main/previews.ts). */
export function previewTools(ctx: ToolContext) {
  const { cwd } = ctx;
  return {
    start_preview: tool({
      description: [
        "Start a preview of your work for the user to look at: a page they open from its link, beside their chat.",
        cwd === null
          ? "Give it html: a page of its own (a prototype, a design to click through, a report), kept by the app."
          : `Give one of: html, a page of its own (a prototype, a design to click through, a report), kept by the app, out of the repository; file, an HTML file of the work's; or command, the work's dev server, which the app runs in this worktree with PORT set to a port that's free as it starts it (a new one each time), so it must serve on ${PORT}. The user is asked before a command runs.`,
        "It opens in a browser tab beside this chat, to check with the browser tools. It gives its link, [title](void-desktop://chat/…/preview/…): put it in what you tell the user of it. Clicked, it opens the page, starting its server again if it's stopped (the app quit, say); its address changes each time, so never give that. Made again with the same title, it replaces that preview, its link the same.",
      ].join(" "),
      inputSchema: z.object({
        title: z.string().min(1).describe('What it shows, in a few words, e.g. "Settings page": its link\'s words'),
        html: z.string().min(1).max(2_000_000).optional().describe("A whole HTML document, self-contained: its styles and scripts in it (libraries from the web)"),
        file: z.string().min(1).optional().describe("Instead: an HTML file, by its path in the worktree (outside it, the user is asked first, and it's served alone: files beside it, its styles or images, don't load)"),
        command: z.string().min(1).optional().describe(`Instead: the dev server's command, serving on ${PORT}, e.g. \`npm run dev -- --port ${PORT}\`, \`python3 -m http.server ${PORT}\``),
        path: z.string().optional().describe("With command: the page on its server to open, e.g. /settings (/ if not given)"),
        wait_seconds: z.number().int().min(5).max(600).optional().describe(`With command: how long it may take to serve on ${PORT}, then for its page to load (${PREVIEW_WAIT_S} if not given)`),
      }),
      execute: async ({ title, html, file, command, path: page, wait_seconds = PREVIEW_WAIT_S }, { toolCallId }) => {
        if ([html, file, command].filter((given) => given !== undefined).length !== 1) throw new Error(cwd === null ? "Give it html." : "Give one of html, file or command.");
        let source: PreviewSource;
        if (html !== undefined) source = { html };
        else if (cwd === null) throw new Error("This chat has no folder: give it html.");
        else if (file !== undefined) {
          // A file outside the worktree is the user's to show, as it is to read: it alone, never what's beside it (and the
          // previews' server checks a file of the work's is in its worktree too, askedFile).
          const { full, outside, failed } = await located({ ...ctx, cwd }, file);
          if (outside) await approveOutside(ctx, toolCallId, "read_file", { verb: "Show", path: full });
          if (failed) throw failed;
          source = { file: full, ...(outside && { alone: true }) };
        } else {
          const server = await withCommitCredit(command ?? "", commandShellName);
          await approve(ctx, toolCallId, "start_preview", server);
          source = { command: server, path: page };
        }
        return makePreview(ctx.threadId, title, source, wait_seconds * 1000);
      },
    }),
  };
}
