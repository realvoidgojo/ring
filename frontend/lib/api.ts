import type {
  AssistantCapabilities,
  ChatSources,
  Conversation,
  DriveCitation,
  DriveDocument,
  DriveSearchFile,
  ExecutionReceipt,
  GoogleTaskList,
  GoogleTasksSyncReport,
  Reminder,
  SourceSelection,
  SuggestedAction,
  Task,
} from "@/lib/types";
import { getRealUserId } from "./user";
import { clearSession } from "./auth";


async function getAuthHeaders() {
  const userId = await getRealUserId();

  if (!userId) {
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    throw new Error("Unauthorized: No active session");
  }

  return {
    "Content-Type": "application/json",
  };
}


export class ApiError extends Error {
  readonly detail?: string;

  constructor(readonly status: number, body: string) {
    super(`API Error (${status}): ${body}`);
    try {
      const parsed = JSON.parse(body);
      this.detail = typeof parsed?.detail === "string" ? parsed.detail : undefined;
    } catch {
      // Proxies may return a plain text error.
    }
  }
}

async function apiFetch(path: string, options: RequestInit = {}) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const finalHeaders: Record<string, string> = {};

  if (options.method === "POST" || options.method === "PATCH" || options.method === "PUT") {
    finalHeaders["Content-Type"] = "application/json";
  }
  if (options.headers) {
    Object.entries(options.headers).forEach(([k, v]) => {
      finalHeaders[k] = v as string;
    });
  }

  const finalOptions: RequestInit = {
    ...options,
    headers: finalHeaders,
    credentials: "include",
  };

  const timeoutId = setTimeout(() => {
    console.warn(`[API] Latency Alert: ${cleanPath} is taking longer than 3 seconds...`);
  }, 3000);

  try {
    const res = await fetch(cleanPath, finalOptions);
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
      throw new ApiError(res.status, detail || res.statusText);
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

export function searchDriveSources(
  query: string,
  signal?: AbortSignal,
  pageToken?: string
): Promise<{
  files: DriveSearchFile[];
  nextPageToken?: string | null;
}> {
  const params = new URLSearchParams({ query });
  if (pageToken) params.set("page_token", pageToken);
  return apiFetch("/api/drive/sources?" + params.toString(), {
    cache: "no-store",
    signal,
  });
}

export function registerDriveSource(file_id: string, signal?: AbortSignal): Promise<DriveDocument> {
  return apiFetch("/api/drive/sources", {
    method: "POST",
    body: JSON.stringify({ file_id }),
    signal,
  });
}

export function getDriveSource(id: string, signal?: AbortSignal): Promise<DriveDocument> {
  return apiFetch("/api/drive/sources/" + encodeURIComponent(id), {
    cache: "no-store",
    signal,
  });
}

export function refreshDriveSource(id: string, signal?: AbortSignal): Promise<DriveDocument> {
  return apiFetch("/api/drive/sources/" + encodeURIComponent(id) + "/refresh", {
    method: "POST",
    signal,
  });
}

export function conversationSources(
  id: string,
  selection?: SourceSelection,
  signal?: AbortSignal
): Promise<ChatSources> {
  return apiFetch(
    "/api/conversations/" + encodeURIComponent(id) + "/sources",
    selection
      ? { method: "PUT", body: JSON.stringify(selection), signal }
      : { cache: "no-store", signal }
  );
}

export async function createConversation(
  userId: string,
  transcript: string,
  tags?: string[],
  options?: {
    summary?: string; messages?: unknown[]; extract?: boolean; timezone?: string;
    sources?: SourceSelection & { request_id: string };
  }
) {
  return apiFetch("/api/conversations", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({
      transcript,
      tags,
      sources: options?.sources,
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

export async function listTasks(
  userId: string,
  params?: { status?: string; tasklist_id?: string; due_filter?: string }
): Promise<Task[]> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.tasklist_id) qs.set("tasklist_id", params.tasklist_id);
  if (params?.due_filter) qs.set("due_filter", params.due_filter);
  const query = qs.toString();
  return apiFetch(query ? `/api/tasks?${query}` : "/api/tasks", {
    headers: await getAuthHeaders(),
    cache: "no-store",
  });
}

export async function createTask(
  userId: string,
  payload: {
    title: string;
    description?: string;
    due_date?: string;
    priority?: "low" | "medium" | "high";
    status?: "todo" | "in_progress" | "done";
    google_tasklist_id?: string;
  }
) {
  return apiFetch("/api/tasks", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload)
  });
}

export async function patchTask(
  userId: string,
  taskId: string,
  payload: Partial<Task> & { clear_due_date?: boolean }
) {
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

export async function getGoogleTaskLists(): Promise<{
  lists: GoogleTaskList[];
  selected_list_ids: string[];
  default_list_id?: string | null;
}> {
  return apiFetch("/api/google/tasks/lists", {
    headers: await getAuthHeaders(),
    cache: "no-store",
  });
}

export async function createGoogleTaskList(title: string): Promise<GoogleTaskList> {
  return apiFetch("/api/google/tasks/lists", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ title }),
  });
}

export async function selectGoogleTaskLists(
  selected_list_ids: string[],
  default_list_id?: string
): Promise<{
  lists: GoogleTaskList[];
  selected_list_ids: string[];
  default_list_id?: string | null;
}> {
  return apiFetch("/api/google/tasks/lists/select", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ selected_list_ids, default_list_id }),
  });
}

export async function syncGoogleTasks(): Promise<GoogleTasksSyncReport> {
  return apiFetch("/api/google/tasks/sync", {
    method: "POST",
    headers: await getAuthHeaders(),
  });
}

export async function migrateLocalTasks(): Promise<GoogleTasksSyncReport> {
  return apiFetch("/api/google/tasks/migrate-local", {
    method: "POST",
    headers: await getAuthHeaders(),
  });
}

export async function resolveTaskConflict(
  taskId: string,
  resolution: "keep_ring" | "use_google"
): Promise<Task | { deleted: boolean; id: string }> {
  return apiFetch(`/api/google/tasks/${encodeURIComponent(taskId)}/resolve`, {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ resolution }),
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

export async function reindexConversation(conversationId: string) {
  return apiFetch(`/api/conversations/${conversationId}/reindex`, {
    method: "POST",
    headers: await getAuthHeaders()
  });
}

export async function getMemoryProfile(userId: string) {
  return apiFetch("/api/memory/profile", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function correctMemoryProfileItem(payload: {
  category: "facts" | "preferences" | "people" | "projects" | "topics";
  old_text: string;
  new_text: string;
}) {
  return apiFetch("/api/memory/profile/items", {
    method: "PATCH",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload),
  });
}

export async function deleteMemoryProfileItem(
  category: "facts" | "preferences" | "people" | "projects" | "topics",
  text: string
) {
  const qs = new URLSearchParams({ category, text }).toString();
  return apiFetch(`/api/memory/profile/items?${qs}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  });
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
export async function listCalendarEvents(
  userId: string,
  range?: { time_min?: string; time_max?: string; max_results?: number }
) {
  const qs = new URLSearchParams();
  if (range?.time_min) qs.set("time_min", range.time_min);
  if (range?.time_max) qs.set("time_max", range.time_max);
  if (range?.max_results) qs.set("max_results", String(range.max_results));
  const query = qs.toString();
  try {
    return await apiFetch(query ? `/api/google/calendar/list?${query}` : "/api/google/calendar/list", {
      headers: await getAuthHeaders(),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 400 &&
        err.detail === "Google Calendar not connected") {
      return { connected: false, events: [] };
    }
    throw err;
  }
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
  const userId = await getRealUserId();
  if (!userId) {
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error("Unauthorized: No active session");
  }
  const form = new FormData();
  form.append("file", blob, "voice.webm");
  form.append("language", language);
  const res = await fetch("/api/assistant/transcribe", {
    method: "POST",
    credentials: "include",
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
  payload: { message: string; history: string[]; zone: string; conversation_id?: string },
  onDelta: (delta: string) => void,
  signal?: AbortSignal
): Promise<{
  reply: string;
  pending?: string;
  action_id?: string;
  action?: string;
  args?: Record<string, string>;
  target?: string;
  result?: any;
  citations?: DriveCitation[];
  suggested_actions?: SuggestedAction[];
  receipt?: ExecutionReceipt;
  results?: Array<{ action: string; result: any }>;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/assistant/turn/stream", {
    method: "POST",
    headers,
    credentials: "include",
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
    const error = new ApiError(res.status, detail);
    throw new Error(typeof error.detail === "string" ? error.detail : "Could not start the reply. Try again.");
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

export async function getAssistantCapabilities(): Promise<AssistantCapabilities> {
  return apiFetch("/api/assistant/capabilities", { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function stageAssistantAction(payload: {
  conversation_id: string;
  action: string;
  args: Record<string, string>;
  citations?: DriveCitation[];
}): Promise<{
  action_id: string;
  action: string;
  status: string;
  args: Record<string, string>;
  missing_fields: string[];
  citations: DriveCitation[];
}> {
  return apiFetch("/api/assistant/actions", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload),
  });
}

export async function confirmAssistantAction(
  actionId: string,
  args?: Record<string, string>
): Promise<{
  action_id: string;
  action: string;
  result: any;
  receipt: ExecutionReceipt;
  reply: string;
  citations?: DriveCitation[];
}> {
  return apiFetch(`/api/assistant/actions/${encodeURIComponent(actionId)}/confirm`, {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(args ? { args } : {}),
  });
}

export async function cancelAssistantAction(actionId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/assistant/actions/${encodeURIComponent(actionId)}/cancel`, {
    method: "POST",
    headers: await getAuthHeaders(),
  });
}

export type WorkflowStepView = {
  step_id: string;
  step_order: number;
  action: string;
  mode: "read" | "write";
  depends_on: string[];
  status: "pending" | "running" | "awaiting_approval" | "succeeded" | "failed" | "skipped" | "cancelled" | "uncertain";
  attempts: number;
  idempotency_key: string;
  approval_id?: string | null;
  result_summary?: Record<string, any> | null;
  error_message?: string | null;
};

export type WorkflowView = {
  id: string;
  status: "queued" | "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled" | "expired" | "uncertain";
  goal: string;
  active_approval_id?: string | null;
  waiting_step_id?: string | null;
  error_summary?: string | null;
  cancel_requested: boolean;
  expires_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  steps: WorkflowStepView[];
};

export async function listWorkflows(limit = 10): Promise<WorkflowView[]> {
  return apiFetch(`/api/workflows?limit=${limit}`, { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function createWorkflow(payload: {
  goal: string;
  steps: Array<{ id: string; action: string; args?: Record<string, string>; depends_on?: string[] }>;
}): Promise<WorkflowView> {
  return apiFetch("/api/workflows", {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify(payload),
  });
}

export async function getWorkflow(id: string): Promise<WorkflowView> {
  return apiFetch(`/api/workflows/${id}`, { headers: await getAuthHeaders(), cache: "no-store" });
}

export async function resumeWorkflow(id: string): Promise<WorkflowView> {
  return apiFetch(`/api/workflows/${id}/resume`, { method: "POST", headers: await getAuthHeaders() });
}

export async function approveWorkflowStep(id: string, approvalId: string): Promise<WorkflowView> {
  return apiFetch(`/api/workflows/${id}/approve`, {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ approval_id: approvalId }),
  });
}

export async function rejectWorkflowStep(id: string, approvalId: string): Promise<WorkflowView> {
  return apiFetch(`/api/workflows/${id}/reject`, {
    method: "POST",
    headers: await getAuthHeaders(),
    body: JSON.stringify({ approval_id: approvalId }),
  });
}

export async function cancelWorkflow(id: string): Promise<WorkflowView> {
  return apiFetch(`/api/workflows/${id}/cancel`, { method: "POST", headers: await getAuthHeaders() });
}
