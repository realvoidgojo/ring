import { getStoredToken, getStoredUser, type RingUser } from "./auth";

export const MOCK_USER_ID = "00000000-0000-0000-0000-000000000000";

export async function getRealUserId(): Promise<string | null> {
  return getStoredUser()?.id || null;
}

export async function getAuthToken(): Promise<string | null> {
  return getStoredToken();
}

export async function getCurrentUser(): Promise<RingUser | null> {
  return getStoredUser();
}

export async function isDemoUser(): Promise<boolean> {
  const userId = await getRealUserId();
  return !userId || userId === MOCK_USER_ID;
}
