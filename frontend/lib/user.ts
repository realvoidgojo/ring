import { supabase } from "./supabase";

export const MOCK_USER_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Returns the real user ID from the Supabase session.
 */
export async function getRealUserId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user?.id || null;
}

/**
 * Returns the Supabase access token (JWT) from the session.
 */
export async function getAuthToken(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token || null;
}

/**
 * Fetches the current authenticated Supabase user.
 */
export async function getSupabaseUser() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) {
    console.error("Error getting Supabase session:", error);
    return null;
  }
  return session?.user ?? null;
}

/**
 * Checks if the user is a demo/guest user.
 * Since we are moving to strict auth, this might return false if no session exists.
 */
export async function isDemoUser(): Promise<boolean> {
  const userId = await getRealUserId();
  return !userId || userId === MOCK_USER_ID;
}
