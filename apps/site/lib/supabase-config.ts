export const PRODUCTION_URL = "https://mehuvnuwnhrvuirpuipr.supabase.co";
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || PRODUCTION_URL;

// Keep the SDK's existing session key so public pages can check for a session without loading the client.
export const sessionKey = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

// Only these pages can start a Google sign-in and receive its callback.
export function isSignInPage(path: string) {
  return path === "/login" || path === "/billing" || path.startsWith("/join/");
}
