/** How new worktrees are made (Settings › New projects): by Void's copy-on-write tool, with the repository's ignored files (node_modules…) cloned; or by git alone, without them. */
export type WorktreeMode = "cow" | "git";
