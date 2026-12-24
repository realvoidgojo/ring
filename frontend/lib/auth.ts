export type RingUser = {
  id: string;
  email?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
  onboarded?: boolean;
};

const TOKEN_KEY = "ring_access_token";
const USER_KEY = "ring_user";

export function getApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/$/, "");
}

export function hasConfiguredApi(): boolean {
  if (process.env.NEXT_PUBLIC_API_BASE_URL) return true;
  if (typeof window !== "undefined") {
    return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  }
  return false;
}

function parseJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function setSession(token: string, user: RingUser): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  const payload = parseJwtPayload(token);
  const exp = typeof payload?.exp === "number" ? payload.exp : 0;
  if (!payload?.sub || (exp && exp * 1000 <= Date.now())) {
    clearSession();
    return null;
  }
  return token;
}

export function getStoredUser(): RingUser | null {
  if (typeof window === "undefined") return null;
  const token = getStoredToken();
  if (!token) return null;
  const raw = localStorage.getItem(USER_KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as RingUser;
    } catch {
      /* fall through to token claims */
    }
  }
  const payload = parseJwtPayload(token);
  if (typeof payload?.sub === "string") {
    return {
      id: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
    };
  }
  return null;
}
