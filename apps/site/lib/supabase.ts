import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isSignInPage, sessionKey, SUPABASE_URL } from "./supabase-config";

export { PRODUCTION_URL, SUPABASE_URL } from "./supabase-config";

/**
 * Void's accounts: the Supabase project the app signs in to (apps/desktop/src/main/account.ts). Its publishable key is
 * public: row level security keeps each person to their own rows.
 */
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_iOU8OSq5qCafYZJcCgXBhA_89EBMZ-b";

let client: SupabaseClient | undefined;

/**
 * Supabase in the browser, made when it's first needed: its session kept in the browser (localStorage). Google's sign-in comes
 * back to the page with a code, which it exchanges for the session as it starts (PKCE).
 */
export function supabase(): SupabaseClient {
  const detectSessionInUrl = isSignInPage(window.location.pathname);
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storageKey: sessionKey, flowType: "pkce", detectSessionInUrl, persistSession: true, autoRefreshToken: true },
  });
  return client;
}
