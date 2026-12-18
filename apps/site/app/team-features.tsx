import AutonomyDemo from "./autonomy-demo";
import MemoryDemo from "./memory-demo";
import MessageIllustration from "./message-illustration";
import ReviewDemo from "./review-demo";
import styles from "./team-features.module.css";

export default function TeamFeatures() {
  return (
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
        <section className={styles.column} id="teammate-messages">
          <h2>Message a teammate’s agent</h2>
          <p className="feature-line">Ask a follow-up in a teammate’s chat. They can approve it or let their agent answer right away.</p>
          <MessageIllustration />
        </section>
        <section className={styles.column} id="auto-review">
          <h2>Intelligent review</h2>
          <p className="feature-line">All changes are checked by reviewer bots that run locally in your project before a push is finalized.</p>
          <ReviewDemo />
        </section>
      </div>
    </div>
  );
}
