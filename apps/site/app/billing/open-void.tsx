import type { ReactNode } from "react";
import enterprise from "../enterprise/enterprise.module.css";
import styles from "./billing.module.css";

export function OpenVoid({ className = `${enterprise.cta} ${styles.open}` }: { className?: string }) {
  return (
    <a className={`button primary ${className}`} href="void-desktop://billing">
      <img src="/brand/cube.png" alt="" width={18} height={20} />
      Open Void
    </a>
  );
}

export function BillingPrompt({ title = "Team billing", message, children }: {
  title?: string;
  message: ReactNode;
  children?: ReactNode;
}) {
  return (
    <main>
      <header className={`${enterprise.hero} ${styles.prompt}`}>
        <div className="site-column">
          <h1 className={enterprise.title}>{title}</h1>
          <p className={enterprise.lead}>{message}</p>
          <OpenVoid />
          {children}
        </div>
      </header>
    </main>
  );
}
