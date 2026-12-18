import type { Metadata } from "next";
import { LuBuilding2, LuCheck, LuUserRound } from "react-icons/lu";
import { siteUrl } from "../../lib/blogs";
import { DownloadButton } from "../downloads";
import enterprise from "../enterprise/enterprise.module.css";
import TeamPlan from "./team-plan";
import styles from "./pricing.module.css";

const description = "Get more out of Void with a team plan.";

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
        </div>
      </header>
      <div className={`site-column ${styles.plans}`}>
        <section className={`${enterprise.card} ${styles.plan}`}>
          <h2><LuUserRound aria-hidden="true" /> Individual</h2>
          <p className={styles.price}>Free</p>
          <ul className={styles.features}>
            <li><LuCheck aria-hidden="true" /> All your chats back up automatically</li>
            <li><LuCheck aria-hidden="true" /> Message from any device</li>
            <li><LuCheck aria-hidden="true" /> Use any model for free</li>
            <li><LuCheck aria-hidden="true" /> 100% open source</li>
          </ul>
          <DownloadButton className={`button ${styles.action}`} />
        </section>
        <TeamPlan />
        <section className={`${enterprise.card} ${styles.plan}`}>
          <h2><LuBuilding2 aria-hidden="true" /> Enterprise</h2>
          <p className={styles.price}>Get in touch</p>
          <ul className={styles.features}>
            <li><LuCheck aria-hidden="true" /> For teams with 100+ members</li>
            <li><LuCheck aria-hidden="true" /> Discuss single sign-on (SSO)</li>
            <li><LuCheck aria-hidden="true" /> Explore custom support SLAs</li>
            <li><LuCheck aria-hidden="true" /> Review security and compliance</li>
          </ul>
          <a className={`button ${styles.action}`} href="/enterprise#contact">
            Contact sales
          </a>
        </section>
      </div>
    </main>
  );
}
