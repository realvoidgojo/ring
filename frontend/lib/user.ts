import { getStoredUser, hydrateSessionUser, type RingUser } from "./auth";

export const MOCK_USER_ID = "00000000-0000-0000-0000-000000000000";

export async function getRealUserId(): Promise<string | null> {
  const user = await getCurrentUser();
  return user?.id || null;
}

export async function getCurrentUser(): Promise<RingUser | null> {
  return getStoredUser() ?? hydrateSessionUser();
}

export async function isDemoUser(): Promise<boolean> {
  const userId = await getRealUserId();
  return !userId || userId === MOCK_USER_ID;
}
