import { gitHubStars } from "../lib/github";
import { siteUrl } from "../lib/site-url";
import SideStars from "./side-stars";
import Sky from "./sky";
import Downloads, { DownloadButton, GitHubButton } from "./downloads";
import TeamFeatures from "./team-features";
import PreviewsDemo from "./previews-demo";
import SpecDemo from "./spec-demo";
import TasksDemo from "./tasks-demo";
import Stars from "./stars";
import WorktreeRace from "./worktree-race";

export const metadata = {
  alternates: { canonical: siteUrl },
  description: "Void is an open source IDE that brings the power of swarms and shared memory to your coding team.",
};

export default async function Home() {
  const stars = await gitHubStars();
  return (
    <main>
      <header className="hero">
        <Sky />
        <div className="copy">
          <h1>An IDE for teams of humans and agents.</h1>
          <p className="tagline">{metadata.description}</p>
          <Downloads stars={stars} />
        </div>
      </header>
      <div className="starry">
        <SideStars />
        <section className="feature" id="organized-swarms">
          <h2>Organized swarms</h2>
          <p className="feature-line">
            Work with a swarm manager instead of micromanaging every subagent. The swarm manager elevates UI, proposals, and questions from its agents.
          </p>
          <div className="showcase-frame">
            <PreviewsDemo />
          </div>
        </section>
        <section className="feature" id="swarm-driven-development">
          <h2>Swarm-driven development</h2>
          <p className="feature-line">
            Swarm managers create subagents and background tasks on your behalf, and they only elevate the things that matter.
          </p>
          <div className="showcase-frame">
            <SpecDemo />
          </div>
        </section>
        <section className="feature">
          <h2>Task-based, not chat-based</h2>
          <p className="feature-line">
            Fire off dozens of tasks in an instant. The task board is self-organizing and syncs across your team.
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
          <p className="feature-line">Work with automatic testing mechanisms that steer your agents, without manually reviewing a single line of code.</p>
          <Stars design="steps" />
        </section>
        <TeamFeatures />
        <section className="closing">
          <h2>Get started with Void</h2>
          <div className="closing-actions">
            <DownloadButton className="button primary" />
            <GitHubButton label="GitHub" stars={null} />
          </div>
        </section>
      </div>
    </main>
  );
}
