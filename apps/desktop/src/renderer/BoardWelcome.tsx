import cubeDark from "./assets/void-cube-dark.webp";
import cube from "./assets/void-cube.webp";

/**
 * Void's logo: its cube as voideditor.com has had it from the start (Feb 2025: its logo_cube_noshadow.png, whose picture the site's
 * header has, brand/cube.png), and on dark its brand's own for dark, the same cube outlined, its faces lifted, so its dark top
 * doesn't sink into the page (brand/void-logo/master/png/void-dark-2048.png); each cut to the cube and drawn at twice its size
 * (docs/design.md, Empty; Logo). Not the app icon's small drawing, a line cube (Mathew's call, Jan 1: "the logo looks like the
 * temu void logo - use the one on the site should be like the legacy version on the website ~ year ago"). Both read as the app
 * loads, so the theme's is whole in the first frame it's in, and the other's there as the theme changes.
 */
for (const src of [cube, cubeDark]) {
  const picture = new Image();
  picture.src = src;
  void picture.decode().catch(() => {});
}

/**
 * Over the box that makes a session, Void's logo over a question (Andrew's call, Dec 29, "Welcome to Void [void icon] Start your
 * first session below"; Mathew's, Dec 31: "should say What should we work on? ... the logo ... should be the standard logo"): a
 * project's page's New session tab, in its middle with the box; All projects' board with nothing on it yet. The box says what to
 * do in it. No question where there's no box to answer it in (`question`: a project's folder disconnected).
 */
export function BoardWelcome({ question = true }: { question?: boolean }) {
  return (
    <div className="kanban-welcome">
      <span className="kanban-welcome-logo">
        <img className="logo-light" src={cube} alt="" draggable={false} />
        <img className="logo-dark" src={cubeDark} alt="" draggable={false} />
      </span>
      {question && <h1>What should we work on?</h1>}
    </div>
  );
}
