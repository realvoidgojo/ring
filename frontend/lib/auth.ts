export type RingUser = {
  id: string;
  email?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
  onboarded?: boolean;
};

const LEGACY_TOKEN_KEY = "ring_access_token";
const USER_KEY = "ring_user";
let inflightSession: Promise<RingUser | null> | null = null;

export function getApiBaseUrl(): string {
  return "";
}

export function hasConfiguredApi(): boolean {
  return true;
}

export function setSessionUser(user: RingUser): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(LEGACY_TOKEN_KEY);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(LEGACY_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  void fetch("/api/auth/logout", {
    method: "POST",
    credentials: "include",
    keepalive: true,
  }).catch(() => {});
}

export function getStoredUser(): RingUser | null {
  if (typeof window === "undefined") return null;
  // Clean up any pre-migration JWT previously saved in localStorage.
  if (localStorage.getItem(LEGACY_TOKEN_KEY)) {
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  }
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as RingUser;
    return parsed?.id ? parsed : null;
  } catch {
    localStorage.removeItem(USER_KEY);
    return null;
  }
}

export async function hydrateSessionUser(): Promise<RingUser | null> {
  if (typeof window === "undefined") return null;
  const cached = getStoredUser();
  if (cached) return cached;
  if (!inflightSession) {
    inflightSession = fetch("/api/auth/session", {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        const user = data?.user as RingUser | undefined;
        if (user?.id) {
          setSessionUser(user);
          return user;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        inflightSession = null;
      });
  }
  return inflightSession;
}
