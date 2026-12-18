import type { Metadata } from "next";
import { LuCheck, LuUserRound } from "react-icons/lu";
import { siteUrl } from "../../lib/blogs";
import { DownloadButton } from "../downloads";
import enterprise from "../enterprise/enterprise.module.css";
import LoginLink from "./login-link";
import TeamPlan from "./team-plan";
import styles from "./pricing.module.css";

const description = "Free forever for solo work. Team sync is free for 7 days or 10 messages, whichever lasts longer.";

export const metadata: Metadata = {
  title: "Void pricing",
  description,
  alternates: { canonical: `${siteUrl}/pricing` },
};

export default function Pricing() {
  return (
    <main className={styles.page}>
      <header className={enterprise.hero}>
        <div className="site-column">
          <h1 className={enterprise.title}>Pricing</h1>
          <p className={enterprise.lead}>{description}</p>
          <div className={styles.account}><LoginLink /></div>
        </div>
      </header>
      <div className={`site-column ${styles.plans}`}>
        <section className={`${enterprise.card} ${styles.plan}`}>
          <h2><LuUserRound aria-hidden="true" /> Free</h2>
          <p className={styles.price}>$0</p>
          <p className={styles.feature}><LuCheck aria-hidden="true" /> No credit card or automatic charges</p>
          <p className={styles.detail}>
            Your 7 days of unlimited sync start when a second person messages the AI.
            Messages across all tasks count toward the 10 free messages, even during the trial.
            Chats still work locally if sync pauses.
          </p>
          <DownloadButton className={`button ${styles.action}`} />
        </section>
        <TeamPlan />
      </div>
    </main>
  );
}
