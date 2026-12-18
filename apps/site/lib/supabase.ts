import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Void's accounts: the Supabase project the app signs in to (apps/desktop/src/main/account.ts). Its publishable key is
 * public: row level security keeps each person to their own rows.
 */
export const PRODUCTION_URL = "https://mehuvnuwnhrvuirpuipr.supabase.co";
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || PRODUCTION_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_iOU8OSq5qCafYZJcCgXBhA_89EBMZ-b";

let client: SupabaseClient | undefined;

// Only these pages can start a Google sign-in and receive its callback.
export function isSignInPage(path: string) {
  return path === "/login" || path === "/billing" || path.startsWith("/join/");
}

/**
 * Supabase in the browser, made when it's first needed: its session kept in the browser (localStorage). Google's sign-in comes
 * back to the page with a code, which it exchanges for the session as it starts (PKCE).
 */
export function supabase(): SupabaseClient {
  const detectSessionInUrl = isSignInPage(window.location.pathname);
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: "pkce", detectSessionInUrl, persistSession: true, autoRefreshToken: true } });
  return client;
}
