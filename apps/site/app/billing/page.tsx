import type { Metadata } from "next";
import Billing from "./billing";
import { BillingPrompt } from "./open-void";
import styles from "./billing.module.css";

export const metadata: Metadata = {
  title: "Team billing · Void",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Desktop can open Stripe in a browser with no Void session. Return links are informational only.
// A return URL never proves payment or changes anyone’s plan.
const messages = {
  success: "Once Stripe confirms payment, your Team plan will appear in Void. This can take a moment.",
  cancel: "Your plan hasn’t changed. You can restart checkout in Void.",
  portal: "Any changes you made in Stripe may take a moment to appear in Void.",
};

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ return?: string | string[] }> }) {
  const { return: from } = await searchParams;
  if (from !== "success" && from !== "cancel" && from !== "portal") return <Billing />;
  return (
    <BillingPrompt title={from === "cancel" ? "Checkout canceled" : "Return to Void"} message={messages[from]}>
      <a className={styles.link} href="/billing">Back to billing</a>
    </BillingPrompt>
  );
}
