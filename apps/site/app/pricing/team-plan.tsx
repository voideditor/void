import type { ReactNode } from "react";
import { LuCheck, LuUsersRound } from "react-icons/lu";
import enterprise from "../enterprise/enterprise.module.css";
import styles from "./pricing.module.css";

type Props = {
  badge?: string;
  managed?: boolean;
  children?: ReactNode;
};

export default function TeamPlan({ badge, managed, children }: Props) {
  return (
    <section className={`${enterprise.card} ${styles.plan} ${children ? styles.selected : ""}`}>
      <div className={styles.heading}>
        <h2><LuUsersRound aria-hidden="true" /> Team</h2>
        {badge && <span className={styles.badge}>{badge}</span>}
      </div>
      <p className={styles.price}>
        {managed ? "Custom" : <>$20<span>/mo</span><small>Billed per seat</small></>}
      </p>
      <ul className={styles.features}>
        <li><LuCheck aria-hidden="true" /> Sync everything in realtime across your team</li>
        <li><LuCheck aria-hidden="true" /> Adds a full memory layer to your project</li>
        {!managed && <li><LuCheck aria-hidden="true" /> First seat is free</li>}
        {!children && <li><LuCheck aria-hidden="true" /> 7 day trial, no card required</li>}
      </ul>
      {children ?? (
        <a className={`button primary ${styles.action}`} href="/billing">
          Upgrade or manage billing
        </a>
      )}
    </section>
  );
}
