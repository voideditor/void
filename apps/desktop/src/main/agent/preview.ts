import { z } from "zod";
import { withCommitCredit } from "../commitCredit";
import { makePreview, PREVIEW_WAIT_S, type PreviewSource } from "../previews";
import { commandShellName } from "../shellEnv";
import { approve, approveOutside, ASKS, located, tool, type ToolContext } from "./context";

/** How a command reads PORT, in the shell that runs it. */
const PORT = commandShellName === "PowerShell" ? "$env:PORT" : "$PORT";

/** Previews of the agent's work, which the user opens from their links (main/previews.ts). */
export function previewTools(ctx: ToolContext) {
  const { cwd } = ctx;
  return {
    start_preview: tool({
      description: [
        "Give the user something to look at, like a page you changed, a design, a report or a prototype. It opens in a browser tab beside this chat, so check it there with the browser tools before you tell the user about it. You get back a link. Put it in your reply, because that's how they open it.",
        cwd === null
          ? "Give html: a whole page that you write here. Void keeps it."
          : `Give one of these:\n- html: a whole page that you write here. Void keeps it, so nothing is added to the repository.\n- file: an HTML file.\n- command: a command that starts your dev server. Void runs it in this worktree and picks a free port each time, so the server has to use ${PORT}. ${ASKS}`,
        "The link keeps working later. If the server has stopped, opening the link starts it again. Always share the link and never the page's address, which changes every time. To update a preview, make it again with the same title, and its link stays the same.",
      ].join("\n\n"),
      inputSchema: z.object({
        title: z.string().min(1).describe('A short name for it, like "Settings page". The link shows this.'),
        html: z.string().min(1).max(2_000_000).optional().describe("The whole HTML document, with its styles and scripts inside it. It can load libraries from the web."),
        file: z.string().min(1).optional().describe("The HTML file's path. It can be outside the worktree, but then Void may ask the user first, and images or styles next to it won't load."),
        command: z.string().min(1).optional().describe(`The command that starts the server, like \`npm run dev -- --port ${PORT}\` or \`python3 -m http.server ${PORT}\`.`),
        path: z.string().optional().describe("With command, the page to open, like /settings (/ by default)."),
        wait_seconds: z.number().int().min(5).max(600).optional().describe(`With command, how long to wait for the server to start, and then for the page to load, in seconds (${PREVIEW_WAIT_S} by default).`),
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
