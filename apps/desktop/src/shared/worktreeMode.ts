/** How new worktrees are made (Settings › New projects): by Void's copy-on-write tool, with the repository's ignored files (node_modules…) cloned; or by git alone, without them. */
export type WorktreeMode = "cow" | "git";

/**
 * The mode picked at first on `platform` (Node's: darwin, linux, win32): Void's copy-on-write tool, but on Windows git's,
 * whose worktrees come far faster there (Windows clones file by file, and only on ReFS and Dev Drives).
 */
export const defaultWorktreeMode = (platform: string): WorktreeMode => (platform === "win32" ? "git" : "cow");
