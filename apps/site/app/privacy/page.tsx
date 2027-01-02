import type { Metadata } from "next";
import { siteUrl } from "../../lib/site-url";
import styles from "../blogs/blog.module.css";

export const metadata: Metadata = {
  title: "Privacy | Void",
  description: "How Void handles Google sign-in, code, chats, team data and analytics, and how to manage or delete your data.",
  alternates: { canonical: `${siteUrl}/privacy` },
};

export default function PrivacyPage() {
  return (
    <main className={styles.shell}>
      <h1 className={styles.title}>Privacy</h1>
      <time className={styles.date} dateTime="2026-12-25">Last updated December 25, 2026</time>
      <article className={styles.content}>
        <p>
          Glass Devtools, Inc. provides Void, an open source editor for working with AI coding agents.
          This policy covers voideditor.com, the Void desktop app and our online services. You can browse
          the site and download Void without an account.
        </p>
        <p>
          For privacy questions or to request a copy, correction or deletion of your data, email{" "}
          <a href="mailto:support@voideditor.com">support@voideditor.com</a>.
        </p>

        <h2>Sign in with Google</h2>
        <p>
          If you choose Google, we receive your Google account ID, email address, email verification
          status and basic profile information, such as your name and profile picture URL. Google
          handles your password. Signing in gives Void no access to your Gmail messages, Google Drive
          files, contacts or calendar.
        </p>
        <p>
          Supabase, our authentication and database provider, stores these details with your Void
          account. We use them to recognize you across devices, sign you in and give you access to
          your teams. Your name or part of your email address can become your display name or your
          first team’s name, which teammates can see.
        </p>
        <p>
          We use your account email for service notices sent through Resend and to fill in the address
          when you request a download link. Shortly after you sign up, we also email you once to ask how
          you found Void, using your first name if Google gave us one. With desktop analytics on,
          PostHog also receives your Void account ID and email to help us understand how people use
          Void. You can turn this off in{" "}
          <strong>Settings → Toggles → Analytics → Don’t share</strong>.
        </p>
        <p>
          We do not sell Google user data or use it for advertising. We do not use Google sign-in data
          or data from Google Workspace APIs to develop, improve or train general-purpose AI or machine
          learning models. We limit our use and sharing of Google user data to providing and improving
          the features described here, in line with the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>,
          including its Limited Use requirements.
        </p>

        <h2>Your account and devices</h2>
        <p>
          You can also register with an email address and password through Supabase. If you connect
          GitHub, we use your GitHub identity to associate you with pull requests and show your username
          to teammates. You can disconnect GitHub in Settings → Account.
        </p>
        <p>
          To recognize signed-in devices and manage sessions, we record an installation ID, operating
          system, processor architecture and app version. The website uses browser storage to keep you
          signed in and return you to the right page. A short-lived cookie supports billing links from
          the desktop app.
        </p>

        <h2>Code, chats and AI providers</h2>
        <p>
          Void stores project settings and chat history on your computer. When an agent works on a task,
          the model provider and tools you or your team select may receive prompts, code, files,
          terminal output, browser content, screenshots and relevant conversation history. These
          services process the information under their own policies. On supported Macs, voice dictation
          runs on your device. The text you send becomes part of your message.
        </p>
        <p>
          If your team enables cloud pull request reviews, Void processes changes and review instructions
          using Amazon Web Services, including Amazon Bedrock. Review results can appear on GitHub as
          checks and comments visible to people with access to the repository.
        </p>

        <h2>What your team can see</h2>
        <p>
          Once you turn on team sharing, eligible sessions in team GitHub projects are shared by default.
          Void syncs repository and branch names, pull request details, session status, messages, agent
          replies and filenames through Supabase. These can include code and personal information.
          Teammates and their agents can read shared conversations and use excerpts with their model
          providers.
        </p>
        <p>
          Choose <strong>Just me</strong> when starting a session to keep that conversation out of team
          sync. We still count messages toward plan limits using the team ID and random message IDs.
          If you stop sharing an existing session, the team copy stays visible until Void successfully
          syncs the change.
        </p>
        <p>
          Project credentials you explicitly share are stored in Supabase Vault for team use and can
          remain available to the team after you leave.
        </p>
        <p>
          Agents can save short project memories as they work. These stay on your computer until you
          share the session with your team. Shared memories are visible to teammates under your name.
          Agents in <strong>Just me</strong> sessions can read project memories but cannot change them.
        </p>

        <h2>Website and desktop analytics</h2>
        <p>
          Vercel hosts the site and processes requests, including IP addresses and browser information.
          We use PostHog in the United States to understand usage and improve Void. On public pages,
          cookies and browser storage help measure visits, referrals, device and browser types, clicks
          and downloads. When enabled, Google Analytics also measures public page views, referrals
          and clicks on Download and GitHub. We exclude sign-in, invitation and billing pages from
          website analytics.
        </p>
        <p>
          Desktop analytics is on by default. Events include features used, provider and model names,
          response times, outcomes and token counts. These events exclude prompt text and source code.
          Activity tied to a random installation ID can be linked to your account when you sign in.
          Turning off desktop analytics stops future desktop analytics events. It leaves website
          analytics and account device registration unchanged.
        </p>

        <h2>Email, support and billing</h2>
        <p>
          Resend delivers account emails, the one we send after you sign up, team notices and requested
          download links. To prevent abuse, we count download requests using hashed email and network
          identifiers. We clear earlier days’ counters the next time we accept a download request.
          Requesting a link doesn’t subscribe you to a mailing list.
        </p>
        <p>
          We use the contact details and messages you send us to respond to you and improve Void.
          The enterprise form saves your name, work email, role and inquiry in Supabase.
          Stripe collects billing contact and payment details at checkout. We exchange team, payer,
          customer and subscription identifiers, seat counts and payment status with Stripe to manage
          your plan.
        </p>

        <h2>How we protect and retain data</h2>
        <p>
          We use HTTPS for connections to our services, a one-time code exchange to protect Google
          sign-in and database access rules that restrict shared records by team membership.
          The desktop app uses your operating system’s credential protection through Electron to store
          session tokens and provider secrets. Local chat files rely on your device’s file permissions.
        </p>
        <p>
          We keep account details, including your Google profile, while your account is active.
          We keep shared content while the team uses it. We retain support and analytics records for
          as long as needed to resolve requests, improve Void and prevent abuse. We may retain
          records longer to meet legal or accounting obligations, resolve disputes or protect the service.
          When we no longer need personal data, we delete or de-identify it.
        </p>

        <h2>Disconnect Google or delete your data</h2>
        <p>
          You can remove Void in your{" "}
          <a href="https://myaccount.google.com/connections">Google Account connections</a>.
          Removing the connection or signing out leaves your Void account and previously stored data in place.
        </p>
        <p>
          To delete your account or the Google data we hold, contact{" "}
          <a href="mailto:support@voideditor.com">support@voideditor.com</a> from your account email
          and tell us what you want removed. We may ask you to verify your identity. Team records,
          copies on your devices and information already sent to independent providers may remain
          after account deletion.
        </p>
        <p>
          We’ll post changes here and update the date above. Before using your Google data for a new
          purpose, we’ll notify you and ask for your consent.
        </p>
      </article>
    </main>
  );
}
