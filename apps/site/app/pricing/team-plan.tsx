import { LuCheck, LuUsersRound } from "react-icons/lu";
import enterprise from "../enterprise/enterprise.module.css";
import styles from "./pricing.module.css";

export default function TeamPlan() {
  return (
    <section className={`${enterprise.card} ${styles.plan}`}>
      <h2><LuUsersRound aria-hidden="true" /> Team</h2>
      <p className={styles.price}>$20<span>/seat per month</span></p>
      <p className={styles.feature}><LuCheck aria-hidden="true" /> Unlimited team sync</p>
      <p className={styles.detail}>
        Each upgraded team is billed separately.
        One or two members cost $20 total per month. With three or more, it’s $20 per member per month.
      </p>
      <a className={`button primary ${styles.action}`} href="/billing">
        Upgrade or manage billing
      </a>
    </section>
  );
}
