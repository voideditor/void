import AutonomyDemo from "./autonomy-demo";
import DictationDemo from "./dictation-demo";
import MemoryDemo from "./memory-demo";
import MessageIllustration from "./message-illustration";
import ReviewDemo from "./review-demo";
import Stars from "./stars";
import styles from "./team-features.module.css";

export default function TeamFeatures() {
  return (
    <>
      <section className="feature" id="auto-review">
        <h2>Self-steering</h2>
        <p className="feature-line">Work with automatic testing mechanisms that steer your agents, without manually reviewing a single line of code.</p>
        <div className={`showcase-frame ${styles.review}`}>
          <ReviewDemo />
        </div>
        <Stars design="steps" />
      </section>
      <div className="feature" id="team-features">
        <div className={styles.columns}>
          <section className={styles.column} id="teammate-messages">
            <h2>Message from anywhere</h2>
            <p className="feature-line">View and message any agent: even the ones running on your teammate&apos;s machine.</p>
            <MessageIllustration />
          </section>
          <section className={styles.column}>
            <h2>Shared memories</h2>
            <p className="feature-line">Memories are automatically created for you and sync across your team.</p>
            <MemoryDemo />
          </section>
          <section className={styles.column}>
            <h2>Levels of autonomy</h2>
            <p className="feature-line">Pick your level of autonomy, from manual review to automatically merging every change.</p>
            <AutonomyDemo />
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
