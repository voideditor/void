import { LuCheck, LuUsersRound } from "react-icons/lu";
import enterprise from "../enterprise/enterprise.module.css";
import styles from "./pricing.module.css";

export default function TeamPlan() {
  return (
    <section className={`${enterprise.card} ${styles.plan}`}>
      <h2><LuUsersRound aria-hidden="true" /> Team</h2>
      <p className={styles.price}>$20<span>/seat per month</span></p>
      <ul className={styles.features}>
        <li><LuCheck aria-hidden="true" /> Sync everything in realtime across your team</li>
        <li><LuCheck aria-hidden="true" /> Adds a full memory layer to your project</li>
        <li><LuCheck aria-hidden="true" /> First seat is free</li>
        <li><LuCheck aria-hidden="true" /> 7 day trial, no card required</li>
      </ul>
      <a className={`button primary ${styles.action}`} href="/billing">
        Upgrade or manage billing
      </a>
    </section>
  );
}
