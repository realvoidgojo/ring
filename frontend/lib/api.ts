import type { Conversation, Reminder, Task } from "@/lib/types";
import { getAuthToken } from "./user";
import { clearSession } from "./auth";


const API_URL_DEFAULT = "http://localhost:8000";
const API = (process.env.NEXT_PUBLIC_API_BASE_URL || API_URL_DEFAULT).replace(/\/$/, "");

if (typeof window !== "undefined") {
  console.log(`[API] Connecting to: ${API}`);
}

async function getAuthHeaders() {
  const token = await getAuthToken();
  
  if (!token) {
    // If we're in the browser and have no token, the user needs to login
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    throw new Error("Unauthorized: No active session");
  }

  return { 
    "Authorization": `Bearer ${token}`,
    "Content-Type": "application/json"
  };
}


async function apiFetch(path: string, options: RequestInit = {}) {
  // Ensure path starts with a slash and API doesn't end with one
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${API}${cleanPath}`;
  
  // Create a clean headers object
  const finalHeaders: Record<string, string> = {};
  
  // 1. Add default Content-Type for mutations
  if (options.method === "POST" || options.method === "PATCH" || options.method === "PUT") {
    finalHeaders["Content-Type"] = "application/json";
  }
  
  // 2. Merge headers from options
  if (options.headers) {
    Object.entries(options.headers).forEach(([k, v]) => {
      finalHeaders[k] = v as string;
    });
  }

  const finalOptions = {
    ...options,
    headers: finalHeaders
  };

  const timeoutId = setTimeout(() => {
    console.warn(`[API] Latency Alert: ${url} is taking longer than 3 seconds. The backend is waking up, this might take a few seconds...`);
  }, 3000);

  try {
    const res = await fetch(url, finalOptions);
    clearTimeout(timeoutId);

    if (!res.ok) {
      if (res.status === 401 && typeof window !== "undefined") {
        clearSession();
      }
      let detail = "";
      try {
        detail = await res.text();
      } catch {
        detail = res.statusText;
      }
      throw new Error(`API Error (${res.status}): ${detail || res.statusText}`);
    }
    return res.status === 204 ? null : res.json();
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err instanceof TypeError) {
      throw new Error("Ring server is currently starting up or unreachable. Please try again in 10 seconds.");
    }
    throw err;
  }
}

export async function listConversations(userId: string): Promise<Conversation[]> {
  return apiFetch("/api/conversations", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function createConversation(
  userId: string,
  transcript: string,
  tags?: string[],
  options?: { summary?: string; messages?: unknown[]; extract?: boolean; timezone?: string }
) {
  return apiFetch("/api/conversations", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({
      transcript,
      tags,
      summary: options?.summary,
      messages: options?.messages,
      extract: options?.extract ?? true,
      timezone: options?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
}

export async function updateConversation(
  conversationId: string,
  payload: {
    transcript?: string;
    summary?: string;
    messages?: unknown[];
    tags?: string[];
    extract?: boolean;
    timezone?: string;
  },
  keepalive = false
) {
  return apiFetch(`/api/conversations/${conversationId}`, {
    method: "PATCH",
    headers: await getAuthHeaders(),
    keepalive,
    body: JSON.stringify({
      ...payload,
      timezone: payload.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
}

export async function deleteConversation(conversationId: string) {
  return apiFetch(`/api/conversations/${conversationId}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  });
}

export async function getConversation(userId: string, id: string) {
  return apiFetch(`/api/conversations/${id}`, { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function listTasks(userId: string): Promise<Task[]> {
  return apiFetch("/api/tasks", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function createTask(
  userId: string,
  payload: { title: string; description?: string; due_date?: string; priority?: "low" | "medium" | "high" }
) {
  return apiFetch("/api/tasks", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload)
  });
}

export async function patchTask(userId: string, taskId: string, payload: Partial<Task>) {
  return apiFetch(`/api/tasks/${taskId}`, {
    method: "PATCH",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload)
  });
}

export async function deleteTask(userId: string, taskId: string) {
  return apiFetch(`/api/tasks/${taskId}`, {
    method: "DELETE",
    headers: await getAuthHeaders()
  });
}

export async function listReminders(userId: string): Promise<Reminder[]> {
  return apiFetch("/api/reminders", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function createReminder(
  userId: string,
  payload: { title: string; body?: string; remind_at: string; source_conversation_id?: string }
) {
  return apiFetch("/api/reminders", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload)
  });
}

export async function clearReminders(userId: string) {
  return apiFetch("/api/reminders", {
    method: "DELETE",
    headers: await getAuthHeaders()
  });
}

export async function deleteReminder(userId: string, reminderId: string) {
  return apiFetch(`/api/reminders/${reminderId}`, {
    method: "DELETE",
    headers: await getAuthHeaders()
  });
}

export async function getMemoryProfile(userId: string) {
  return apiFetch("/api/memory/profile", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function listMemoryNodes(userId: string) {
  return apiFetch("/api/memory/nodes", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function deleteMemoryNode(userId: string, nodeId: string) {
  return apiFetch(`/api/memory/nodes/${nodeId}`, {
    method: "DELETE",
    headers: await getAuthHeaders()
  });
}

export async function updateMemoryNode(userId: string, nodeId: string, payload: { summary: string, payload: any }) {
  return apiFetch(`/api/memory/nodes/${nodeId}`, {
    method: "PATCH",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload)
  });
}

export async function retrieveContext(userId: string, query: string) {
  return apiFetch("/api/context/retrieve", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ query, limit: 5 })
  });
}

export async function getGoogleAuthUrl(userId: string) {
  return apiFetch("/api/auth/google/authorize", { headers: await getAuthHeaders() });
}

export async function getGoogleStatus(userId: string) {
  try {
    return await apiFetch("/api/auth/google/status", { headers: await getAuthHeaders(), cache: "no-store" });
  } catch {
    return { connected: false };
  }
}

export async function updateGoogleSettings(userId: string, settings: any) {
  return apiFetch("/api/auth/google/settings", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(settings)
  });
}

// Google Workspace Tools
export async function listCalendarEvents(userId: string) {
  return apiFetch("/api/google/calendar/list", { headers: await getAuthHeaders() });
}
export async function scheduleEvent(userId: string, event: any) {
  return apiFetch("/api/google/calendar/schedule", {
    method: "POST", headers: await getAuthHeaders(), body: JSON.stringify(event)
  });
}
export async function scheduleEventHybrid(userId: string, transcript: string, eventData?: any) {
  // Extract user's exact timezone natively
  const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  
  return apiFetch("/api/schedule_event", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ 
      transcript, 
      event_data: eventData, 
      timezone: userTimezone // <-- Send the local timezone
    })
  });
}
export async function searchDrive(userId: string, query: string) {
  return apiFetch(`/api/google/drive/search?query=${encodeURIComponent(query)}`, { headers: await getAuthHeaders() });
}
export async function readDriveFile(userId: string, fileId: string) {
  return apiFetch(`/api/google/drive/read?file_id=${fileId}`, { headers: await getAuthHeaders() });
}
export async function listEmails(userId: string) {
  return apiFetch("/api/google/gmail/list", { headers: await getAuthHeaders() });
}
export async function draftEmail(userId: string, email: any) {
  return apiFetch("/api/google/gmail/draft", {
    method: "POST", headers: await getAuthHeaders(), body: JSON.stringify(email)
  });
}

export async function postAuthenticated(path: string, payload: unknown) {
  return apiFetch(path, { method: "POST", headers: await getAuthHeaders(), body: JSON.stringify(payload) });
}

export async function transcribeAudio(blob: Blob, language = "en", signal?: AbortSignal): Promise<{ text: string }> {
  const token = await getAuthToken();
  if (!token) {
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("Unauthorized: No active session");
  }
  const form = new FormData();
  form.append("file", blob, "voice.webm");
  form.append("language", language);
  const res = await fetch(`${API}/api/assistant/transcribe`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal,
  });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") clearSession();
    throw new Error(`API Error (${res.status})`);
  }
  return res.json();
}

export async function streamAssistantTurn(
  payload: { message: string; history: string[]; zone: string },
  onDelta: (delta: string) => void,
  signal?: AbortSignal
): Promise<{
  reply: string;
  pending?: string;
  action?: string;
  args?: Record<string, string>;
  target?: string;
  result?: any;
  results?: Array<{ action: string; result: any }>;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${API}/api/assistant/turn/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") clearSession();
    let detail = "";
    try {
      detail = await res.text();
    } catch {
      detail = res.statusText;
    }
    throw new Error(detail || `API Error (${res.status})`);
  }
  if (!res.body) {
    return postAuthenticated("/api/assistant/turn", payload);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalPayload: any = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let splitAt = buffer.indexOf("\n\n");
    while (splitAt !== -1) {
      const rawBlock = buffer.slice(0, splitAt);
      buffer = buffer.slice(splitAt + 2);
      splitAt = buffer.indexOf("\n\n");
      let eventName = "message";
      let dataStr = "";
      for (const line of rawBlock.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);
      if (eventName === "delta" && parsed.delta) {
        onDelta(parsed.delta);
      } else if (eventName === "error") {
        throw new Error(parsed.detail || "Assistant unavailable.");
      } else if (eventName === "done") {
        finalPayload = parsed;
      }
    }
  }

  if (!finalPayload) {
    throw new Error("Assistant response ended unexpectedly.");
  }
  return finalPayload;
}

export async function disconnectGoogle(userId: string) {
  return apiFetch("/api/auth/google/disconnect", {
    method: "POST",
    headers: await getAuthHeaders()
  });
}

export async function sendBriefEmail(userId: string, payload: { event_id: string, summary: string, attendees: string[] }) {
  return apiFetch("/api/brief/send_email", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload)
  });
}

export async function getProfile() {
  return apiFetch("/api/auth/profile", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function updateProfile(displayName: string) {
  return apiFetch("/api/auth/profile", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ display_name: displayName })
  });
}

export async function getVoiceTools(): Promise<Record<string, string[]>> {
  return apiFetch("/api/assistant/tools", { headers: await getAuthHeaders(), cache: "no-store" });
}
