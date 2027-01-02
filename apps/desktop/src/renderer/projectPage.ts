/**
 * What a project's page shows (docs/design.md, A project's page; Mathew's call, Jan 2: "a plain logo+What should we get started
 * with ... and the chatbar, nothing fucking else, no session list no pr bots"): its cube, its question and its box alone
 * ("home"), where every way to it lands; or its board, its PR bots and sessions over the box ("board"), which View on board opens.
 */
export type ProjectPage = "home" | "board";

/** Where the ways to a project's page land: it; the checks' (--mock-ai, VOID_PROJECT_PAGE=board: main.ts), its board, as they were written for. */
export const FIRST_PAGE: ProjectPage = window.bridge.projectPage ?? "home";

/** What a project's view shows (shell.ts's View: `page`, View on board's; none, FIRST_PAGE). */
export const projectPage = (view: { page?: ProjectPage | undefined }): ProjectPage => view.page ?? FIRST_PAGE;
