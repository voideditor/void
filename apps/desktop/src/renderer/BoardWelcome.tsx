import cube from "./assets/void-cube.webp";

/**
 * Void's logo: its cube as voideditor.com has had it from the start (Feb 2025: its logo_cube_noshadow.png, whose picture the site's
 * header has, brand/cube.png), cut to the cube and drawn at twice its size (docs/design.md, Empty); the same on light and dark, its
 * dark faces reading on both. Not the app icon's small drawing, a line cube (Mathew's call, Jan 1: "the logo looks like the temu
 * void logo - use the one on the site should be like the legacy version on the website ~ year ago"). Read as the app loads, so
 * it's whole in the first frame it's in.
 */
const picture = new Image();
picture.src = cube;
void picture.decode().catch(() => {});

/**
 * A board with nothing on it yet, no session of anyone's and no PR bot: in its middle, over the box that makes its first, Void's
 * logo over a question (Andrew's call, Dec 29, "Welcome to Void [void icon] Start your first session below"; Mathew's, Dec 31:
 * "should say What should we work on? ... the logo ... should be the standard logo"). The box says what to do in it.
 */
export function BoardWelcome() {
  return (
    <div className="kanban-welcome">
      <img className="kanban-welcome-logo" src={cube} alt="" draggable={false} />
      <h1>What should we work on?</h1>
    </div>
  );
}
