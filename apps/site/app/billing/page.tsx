import type { Metadata } from "next";
import styles from "../join/join.module.css";
import Billing from "./billing";

export const metadata: Metadata = {
  title: "Team billing · Void",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Desktop can open Stripe in a browser with no Void session. Return links are informational only.
// A return URL never proves payment or changes anyone’s plan.
function Return({ from }: { from: "success" | "cancel" | "portal" }) {
  return (
    <>
      <h1 className={styles.title}>{from === "cancel" ? "Checkout canceled" : "Return to Void"}</h1>
      <p className={styles.text}>
        {from === "success" && "Once Stripe confirms payment, your Team plan will appear in Void. This can take a moment."}
        {from === "cancel" && "Your plan hasn’t changed. You can restart checkout in Void."}
        {from === "portal" && "Any changes you made in Stripe may take a moment to appear in Void."}
      </p>
      <a className="button primary" href="void-desktop://billing">Open Void</a>
      <div className={styles.links}><a className={styles.link} href="/billing">Back to billing</a></div>
    </>
  );
}

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ return?: string | string[] }> }) {
  const { return: from } = await searchParams;
  return (
    <main className={styles.page}>
      <div className={styles.column}>
        {from === "success" || from === "cancel" || from === "portal" ? <Return from={from} /> : <Billing />}
      </div>
    </main>
  );
}
