"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useState } from "react";
import { googlePageView } from "../lib/google-analytics";

export default function GoogleAnalytics() {
  const path = usePathname();
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    setEnabled(googlePageView());
  }, [path]);
  return enabled ? <Script strategy="lazyOnload" src="https://www.googletagmanager.com/gtm.js?id=GTM-T7SBF426" /> : null;
}
