import { VoidMark } from "./ui/VoidMark";

/**
 * A board with nothing on it yet, no session of anyone's and no PR bot: in its middle, over the box that makes its first (Andrew's call,
 * Dec 29: "if there are no sessions or PRs can we write in the center Welcome to Void [void icon] Start your first session below").
 */
export function BoardWelcome() {
  return (
    <div className="kanban-welcome">
      <h1>Welcome to Void<VoidMark size={20} /></h1>
      <p>Start your first session below.</p>
    </div>
  );
}
