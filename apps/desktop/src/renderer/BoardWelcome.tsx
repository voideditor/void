import voidDark from "./assets/logos/void-dark.svg?raw";
import voidLight from "./assets/logos/void.svg?raw";
import { themed } from "./ui/logo";

/**
 * Void's logo, the app icon's cube as its brand draws it for small sizes (brand/void-logo/svg/favicon.svg, its edges on whole
 * pixels): its brand's own for dark there, its outline light so the cube's dark top doesn't sink into the page (docs/design.md, Logo).
 */
const LOGO = themed(voidLight, voidDark);

/**
 * A board with nothing on it yet, no session of anyone's and no PR bot: in its middle, over the box that makes its first, Void's
 * logo over a question (Andrew's call, Dec 29, "Welcome to Void [void icon] Start your first session below"; Mathew's, Dec 31:
 * "should say What should we work on? ... the logo ... should be the standard logo"). The box says what to do in it.
 */
export function BoardWelcome() {
  return (
    <div className="kanban-welcome">
      <span className="kanban-welcome-logo" aria-hidden dangerouslySetInnerHTML={{ __html: LOGO }} />
      <h1>What should we work on?</h1>
    </div>
  );
}
