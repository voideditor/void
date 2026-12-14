import { gitHubStars } from "../lib/github";
import Sky from "./sky";
import Downloads, { DownloadButton, GitHubButton } from "./downloads";
import PreviewsDemo from "./previews-demo";
import SpecDemo from "./spec-demo";
import TasksDemo from "./tasks-demo";
import Stars from "./stars";
import WorktreeRace from "./worktree-race";

export default async function Home() {
  const stars = await gitHubStars();
  return (
    <main>
      <header className="hero">
        <Sky />
        <div className="copy">
          <h1>Get more done with your AI agents.</h1>
          <p className="tagline">New interfaces for working with specs, swarms, and dispatch agents.</p>
          <Downloads stars={stars} />
        </div>
      </header>
      <section className="feature">
        <h2>Swarm-driven development</h2>
        <p className="feature-line">
          Send many messages at a time to each task&rsquo;s Swarm Manager. Managers create subagents and background tasks on your behalf, and they
          only elevate the items that matter.
        </p>
        <div className="showcase-frame">
          <SpecDemo />
        </div>
      </section>
      <section className="feature">
        <h2>See it running</h2>
        <p className="feature-line">
          Subagents start previews of what they build: a page, or the app itself on a dev server. The Swarm Manager links you to each one, and to
          the agent that made it.
        </p>
        <div className="showcase-frame">
          <PreviewsDemo />
        </div>
      </section>
      <section className="feature">
        <h2>Task-based, not chat-based</h2>
        <p className="feature-line">
          Fire off dozens of tasks in an instant. The task board is self-organizing and syncs across your team, so there&rsquo;s little overhead to
          quickly knocking out dozens of PRs.
        </p>
        <div className="showcase-frame">
          <TasksDemo />
        </div>
      </section>
      <section className="feature">
        <h2>Built for swarms</h2>
        <p className="feature-line">
          Void implements a new copy-on-write protocol for starting worktrees, so you can create swarms 6x faster and with 20x less
          disk usage.
        </p>
        <WorktreeRace />
      </section>
      <section className="feature">
        <h2>Self-steering</h2>
        <p className="feature-line">Void comes with automatic testing mechanisms that steer your agents, without manually reviewing a single line of code.</p>
        <Stars design="steps" />
      </section>
      <section className="closing">
        <h2>Get more done with your AI agents.</h2>
        <div className="closing-actions">
          <DownloadButton className="button primary" />
          <GitHubButton label="GitHub" stars={null} />
        </div>
      </section>
    </main>
  );
}
