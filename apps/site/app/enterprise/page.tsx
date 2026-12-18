import type { Metadata } from "next";
import { siteUrl } from "../../lib/blogs";
import { DownloadButton } from "../downloads";
import ContactForm from "./contact-form";
import styles from "./enterprise.module.css";

export const metadata: Metadata = {
  title: "Void for Enterprise",
  description: "The AI code editor built for teams. Void is open source, model agnostic, and built to accelerate software development on your team.",
  alternates: { canonical: `${siteUrl}/enterprise` },
};

/**
 * void-dispatch.com/enterprise: Void for teams. The hero over the sky's still, and under it, Contact sales: a form kept in
 * Supabase (contact-form.tsx). Between the site's header and footer (layout.tsx).
 */
export default function Enterprise() {
  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className="site-column">
          <p className={styles.eyebrow}>Void for Enterprise</p>
          <h1 className={styles.title}>The AI code editor built for teams</h1>
          <p className={styles.lead}>Void is open source, model agnostic, and built to accelerate software development on your team.</p>
          <div className={styles.actions}>
            <a className={`button primary ${styles.cta}`} href="#contact">
              Contact us
            </a>
            <DownloadButton className={`button ${styles.cta}`} />
          </div>
          <p className={styles.trusted}>
            Trusted by over <strong>200k+</strong> developers
          </p>
        </div>
      </header>

      <section className={styles.section}>
        <div id="contact" className={`site-column ${styles.contact}`}>
          <h2 className={styles.heading}>Contact sales</h2>
          <div className={styles.card}>
            <ContactForm />
          </div>
        </div>
      </section>
    </main>
  );
}
