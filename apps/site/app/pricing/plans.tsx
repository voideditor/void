import type { ReactNode } from "react";
import enterprise from "../enterprise/enterprise.module.css";
import styles from "./pricing.module.css";

type Props = {
  title: string;
  lead: ReactNode;
  children: ReactNode;
};

export default function Plans({ title, lead, children }: Props) {
  return (
    <main className={styles.page}>
      <header className={enterprise.hero}>
        <div className="site-column">
          <h1 className={enterprise.title}>{title}</h1>
          <p className={enterprise.lead}>{lead}</p>
        </div>
      </header>
      <div className={`site-column ${styles.plans}`}>{children}</div>
    </main>
  );
}
