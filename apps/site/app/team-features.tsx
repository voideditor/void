import AutonomyDemo from "./autonomy-demo";
import MemoryDemo from "./memory-demo";
import ReviewDemo from "./review-demo";
import styles from "./team-features.module.css";

/**
 * Intelligent review spans the page above Levels of autonomy and Shared memory.
 * On narrow screens the two cards stack in reading order.
 */
export default function TeamFeatures() {
  return (
    <>
      <section className="feature" id="auto-review">
        <h2>Intelligent review</h2>
        <p className="feature-line">All changes are checked by reviewer bots that run locally in your project before a push is finalized.</p>
        <div className="showcase-frame">
          <ReviewDemo />
        </div>
      </section>
      <div className="feature" id="team-features">
        <div className={styles.columns}>
          <section className={styles.column}>
            <h2>Levels of autonomy</h2>
            <p className="feature-line">Pick your level of autonomy, from manual review to automatically merging every change.</p>
            <AutonomyDemo />
          </section>
          <section className={styles.column}>
            <h2>Shared memory</h2>
            <p className="feature-line">Memories and chat messages automatically sync across your team.</p>
            <MemoryDemo />
          </section>
        </div>
      </div>
    </>
  );
}
