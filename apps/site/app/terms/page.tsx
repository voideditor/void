import type { Metadata } from "next";
import { REPO } from "../../lib/github";
import { siteUrl } from "../../lib/site-url";
import styles from "../blogs/blog.module.css";

export const metadata: Metadata = {
  title: "Terms | Void",
  description: "Terms for using Void’s website, AI coding agents and team services, including subscriptions and cancellation.",
  alternates: { canonical: `${siteUrl}/terms` },
};

export default function TermsPage() {
  return (
    <main className={styles.shell}>
      <h1 className={styles.title}>Terms</h1>
      <time className={styles.date} dateTime="2026-12-25">Last updated December 25, 2026</time>
      <article className={styles.content}>
        <p>
          These terms of service are an agreement between you and Glass Devtools, Inc. (“we” or “us”).
          They cover voideditor.com and the online services we provide through Void, including accounts,
          team sync and cloud reviews. By using these services, you agree to these terms. If you use
          Void on behalf of an organization, you must have authority to accept these terms for it.
        </p>

        <h2>Open source software</h2>
        <p>
          The Void desktop app is available under the{" "}
          <a href={`${REPO}/blob/main/LICENSE`}>MIT License</a>. That license governs your rights
          to use, modify and distribute the software. These terms don’t limit those rights. Third-party
          components remain subject to their own licenses.
        </p>

        <h2>Your account and team</h2>
        <p>
          Keep your account information accurate and protect your sign-in credentials, invitation
          links and API keys. If you suspect someone has accessed your account without permission,
          contact <a href="mailto:support@voideditor.com">support@voideditor.com</a>.
        </p>
        <p>
          Only invite people authorized to access your team’s work. Eligible sessions in team GitHub
          projects are shared by default. Teammates and their agents can read shared conversations
          and project memories. Choose <strong>Just me</strong> when starting a session to keep its
          conversation out of team sync.
        </p>

        <h2>Your code and content</h2>
        <p>
          You keep your rights to the code, prompts, files and other content you provide. You give us
          permission to host, copy, process and transmit that content only as needed to operate the
          services you use. This includes sharing content with your team and sending relevant context
          to the providers you or your team select.
        </p>
        <p>
          Make sure you have permission to use and share the material you give Void, including
          client code and confidential information.
        </p>

        <h2>Information we collect</h2>
        <p>
          We collect account details, information about your signed-in devices, content you share with
          your team, billing details and usage data. The desktop app sends usage data by default, such as
          the features, providers and models you use and whether replies succeed. This data doesn’t include
          your prompts or code. You can turn off <strong>Analytics</strong> in{" "}
          <strong>Settings → Toggles</strong>.
        </p>
        <p>
          <a href="/privacy">Privacy</a> lists what we collect, who processes it and how to request a
          copy or deletion.
        </p>

        <h2>AI agents and connected services</h2>
        <p>
          Depending on the permissions you grant, agents can edit files, run commands, use a browser
          and push or merge code. Some actions can run without asking you again. Choose permissions
          carefully, keep backups and review changes before relying on them.
        </p>
        <p>
          AI output can be inaccurate, insecure or similar to existing work. You’re responsible for
          testing the results and checking any license obligations before using or distributing them.
          When you connect a model provider, repository host or other external tool, its own terms,
          usage limits and fees may apply.
        </p>

        <h2>Acceptable use</h2>
        <p>
          Use the services only for lawful purposes and with permission from the people whose systems
          or data you access. Don’t use Void to distribute malware, steal credentials, infringe
          someone else’s rights, bypass access or billing controls, or disrupt the service for others.
          These limits also apply to actions you direct an agent to take.
        </p>

        <h2>Free use and team trials</h2>
        <p>
          Individual use is free. A team’s seven days of unlimited sync start when a second member
          sends their first message to an agent. The team’s first ten user messages are also covered,
          including messages sent before and during that week. The trial requires no payment method
          and ends without a charge.
        </p>
        <p>
          Once both allowances run out, new shared messages stay on your device. You can keep working
          locally. If the team upgrades, pending shared messages and replies sync automatically.
        </p>

        <h2>Subscriptions and cancellation</h2>
        <p>
          Each paid team has a separate subscription. The first seat is free and each additional
          seat costs US$20 per month on the standard <a href="/pricing">Team plan</a>. The team
          owner approves paid additions. We prorate seat changes for the remaining billing period
          and apply the adjustment to the next invoice.
        </p>
        <p>
          <strong>Subscriptions renew monthly until canceled.</strong> When you complete checkout,
          you authorize Stripe to charge your payment method for the recurring subscription and
          approved seat changes. If a payment fails, we may pause paid sync until payment is restored.
        </p>
        <p>
          To stop renewal, the team owner can open <a href="/billing">Manage billing</a>, choose
          the team and cancel in Stripe before the next renewal. Access continues through the paid
          period. Uninstalling Void or signing out leaves the subscription active. For billing questions
          or refund requests, email <a href="mailto:support@voideditor.com">support@voideditor.com</a>.
        </p>

        <h2>Service availability and responsibility</h2>
        <p>
          We provide the online services as available. We can’t guarantee uninterrupted access,
          error-free results or recovery of lost work. Keep independent copies of important files.
          To the extent permitted by law, we exclude implied warranties and liability for indirect
          or consequential losses. Nothing in these terms limits rights or remedies you have under
          applicable law that cannot be waived.
        </p>

        <h2>Ending access and changes to these terms</h2>
        <p>
          You can stop using the services at any time. We may restrict or suspend access if you
          violate these terms, put other users or the service at risk, or if the law requires it.
          You can contact us to ask about a restriction or request account deletion.
        </p>
        <p>
          We’ll post updated terms here and revise the date above. We’ll give notice of material
          changes before they take effect. For questions about these terms, contact Glass Devtools,
          Inc. at <a href="mailto:support@voideditor.com">support@voideditor.com</a>.
        </p>
      </article>
    </main>
  );
}
