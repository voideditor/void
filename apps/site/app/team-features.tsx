import AutonomyDemo from "./autonomy-demo";
import DictationDemo from "./dictation-demo";
import MemoryDemo from "./memory-demo";
import MessageIllustration from "./message-illustration";
import ReviewDemo from "./review-demo";
import styles from "./team-features.module.css";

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
            <h2>Memories</h2>
            <p className="feature-line">Memories are automatically created for you and sync across your team.</p>
            <MemoryDemo />
          </section>
          <section className={styles.column} id="teammate-messages">
            <h2>Message from anywhere</h2>
            <p className="feature-line">View your teammate's chats, and send messages to their agents.</p>
            <MessageIllustration />
          </section>
          <section className={styles.column} id="voice-dictation">
            <h2>Voice dictation</h2>
            <p className="feature-line">Dictate tasks and replies on Apple silicon Macs running macOS 26 or later.</p>
            <DictationDemo />
          </section>
        </div>
      </div>
    </>
  );
}
