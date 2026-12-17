import AutonomyDemo from "./autonomy-demo";
import MemoryDemo from "./memory-demo";
import ReviewDemo from "./review-demo";
import styles from "./team-features.module.css";

/**
 * What Void does for a team, near the page's foot: its reviewer agents across the column; under them, side by side, Shared
 * memory and Auto-push (one under the other on a narrow screen), each its title, its line, and its card.
 */
export default function TeamFeatures() {
  return (
    <>
      <section className="feature" id="auto-review">
        <h2>Reviewer agents</h2>
        <p className="feature-line">All changes are reviewed locally by reviewer bots that live in your project and run automatically.</p>
        <div className="showcase-frame">
          <ReviewDemo />
        </div>
      </section>
      <div className="feature" id="team-features">
        <div className={styles.columns}>
          <section className={styles.column}>
            <h2>Shared memory</h2>
            <p className="feature-line">Memories and chat messages auto-sync across your team.</p>
            <MemoryDemo />
          </section>
          <section className={styles.column}>
            <h2>Auto-push</h2>
            <p className="feature-line">Pick the level of autonomy for your agents, from manual review to auto-merging every change.</p>
            <AutonomyDemo />
          </section>
        </div>
      </div>
    </>
  );
}
