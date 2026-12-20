"use client";

import type { User } from "@supabase/supabase-js";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isSignInPage, sessionKey } from "../lib/supabase-config";

export type Account = { user: User | null; error?: string; desktop?: boolean };
const BrowserAccount = createContext<Account | undefined>(undefined);
export const useAccount = () => useContext(BrowserAccount);
const UpdateAccount = createContext<(account: Account) => void>(() => {});
export const useUpdateAccount = () => useContext(UpdateAccount);

// A new identity must discard the old account's invitation confirmation and billing data.
// Refreshing a token for the same account should leave the current form alone.
export const accountKey = ({ user, desktop, error }: Account) => JSON.stringify([user?.id, user?.email, desktop, !!error]);

export function SiteAccount({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account>();
  const path = usePathname();
  const billing = path === "/billing";
  const callback = isSignInPage(path);

  useEffect(() => {
    const { hash, search, pathname } = window.location;
    const query = new URLSearchParams(search);
    // A desktop link is for one team, possibly owned by someone else. Don't show a
    // browser identity or turn the billing credential into a website sign-in.
    if (billing && (hash.startsWith("#handoff=") || query.get("team"))) {
      setAccount({ desktop: true, user: null });
      return;
    }

    let active = true;
    let unsubscribe: (() => void) | undefined;
    async function watch() {
      const { supabase } = await import("../lib/supabase");
      if (!active) return;
      const auth = supabase().auth;
      const { error } = await auth.initialize();
      if (!active) return;
      const googleError = callback && (query.get("error_description") || query.get("error"));
      if (callback && (query.has("code") || googleError)) {
        window.history.replaceState(window.history.state, "", pathname);
      }
      const { data } = auth.onAuthStateChange((event, session) => {
        if (!active) return;
        const problem = event === "INITIAL_SESSION" ? googleError || error?.message : undefined;
        setAccount({ user: session?.user ?? null, error: problem });
      });
      unsubscribe = data.subscription.unsubscribe;
    }
    function start() {
      window.removeEventListener("storage", onStorage);
      void watch().catch(() => {
        if (active) setAccount({ user: null, error: "Couldn’t load your account. Try again." });
      });
    }
    // A visitor without a session can still sign in from another tab.
    function onStorage(event: StorageEvent) {
      if (event.key === sessionKey && event.newValue) start();
    }
    let needsAuth = true;
    try {
      needsAuth = callback || !!localStorage.getItem(sessionKey);
    } catch { /* Let the SDK handle unavailable storage. */ }
    if (needsAuth) start();
    else {
      setAccount({ user: null });
      window.addEventListener("storage", onStorage);
    }
    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      unsubscribe?.();
    };
  }, [billing, callback]);

  return (
    <BrowserAccount.Provider value={account}>
      <UpdateAccount.Provider value={setAccount}>{children}</UpdateAccount.Provider>
    </BrowserAccount.Provider>
  );
}

// Only ever return to a known page. No invite tokens, Google codes, or desktop links.
const returnKey = "void-login-return";
const returnPath = (path: string) => /^\/(pricing|enterprise|billing|blogs(?:\/[a-z0-9-]+)?)$/.test(path) ? path : "/";

export function rememberPage() {
  try {
    sessionStorage.setItem(returnKey, returnPath(window.location.pathname));
  } catch { /* Storage can be unavailable in private browsing. */ }
}

export function returnAfterLogin() {
  let path = "/";
  try {
    const previous = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    if (previous) path = returnPath(previous);
  } catch { /* Fall back to home. */ }
  window.location.replace(path);
}
