import { ApiError } from "@/lib/api";

export const MAX_CHAT_SOURCES = 20;

export function isValidDriveUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname === "drive.google.com" || parsed.hostname === "docs.google.com";
  } catch {
    return false;
  }
}

export function isDriveDisconnectedError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.status !== 400 && err.status !== 409) return false;
  const detail = (err.detail || "").toLowerCase();
  return detail.includes("connect") || detail.includes("drive");
}

export function formatSourceError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return "Indexing is busy right now. Retry in a moment.";
    }
    if (err.status === 415) {
      return "Choose a supported document, presentation or spreadsheet.";
    }
    if (err.status === 404) {
      return "This file is unavailable in Google Drive.";
    }
    if (err.status === 400 || err.status === 409) {
      const detail = err.detail?.trim() || "";
      if (/connect|reconnect/i.test(detail)) {
        return "Google Drive is disconnected. Open Apps to reconnect.";
      }
      if (detail && !detail.startsWith("{") && detail.length <= 160) {
        return detail;
      }
    }
    if (err.detail && !err.detail.trim().startsWith("{") && err.detail.length <= 160) {
      return err.detail;
    }
    return fallback;
  }
  if (err instanceof Error && err.message) {
    const msg = err.message.trim();
    if (!msg.startsWith("API Error") && !msg.startsWith("{") && msg.length <= 160) {
      return msg;
    }
  }
  return fallback;
}
