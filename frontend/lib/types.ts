export type DriveCitation = {
  id: number;
  document_id: string;
  chunk_number: number;
  name: string;
  url: string;
  page: number | null;
  heading: string | null;
};

export type SuggestedAction = {
  id: string;
  label: string;
  action: string;
  args?: Record<string, string>;
  missing_fields?: string[];
  citations?: DriveCitation[];
  text?: string;
};

export type ExecutionReceipt = {
  action: string;
  status: "succeeded";
  title: string;
  summary: string;
  provider_id?: string | null;
  link?: string | null;
  details?: Record<string, string>;
  timestamp?: string;
};

export type CapabilityAction = {
  action: string;
  label: string;
  category: "mail" | "calendar" | "drive" | "personal";
  prompt: string;
  available: boolean;
};

export type AssistantCapabilities = {
  google_connected: boolean;
  integrations: { mail: boolean; calendar: boolean; drive: boolean; tasks?: boolean };
  actions: CapabilityAction[];
};

export type ConversationMessage = {
  citations?: DriveCitation[];
  suggested_actions?: SuggestedAction[];
  receipt?: ExecutionReceipt;
  who: string;
  text?: string;
  result?: { action: string; data: any };
};

export type DriveSearchFile = {
  group: "document" | "slide" | "sheet";
  label: string;
  id: string;
  name: string;
  mimeType: string;
};

export type DriveDocument = {
  label?: string;
  id: string;
  file_id: string;
  name: string;
  mime_type: string;
  web_link: string | null;
  modified_time: string;
  status: "pending" | "indexing" | "ready" | "failed";
  error: string | null;
  indexed_at: string | null;
};

export type SourceSelection = { document_ids: string[]; enabled: boolean };
export type ChatSources = { documents: DriveDocument[]; enabled: boolean };

export type Conversation = {
  sources_enabled?: boolean;
  id: string;
  user_id: string;
  transcript: string;
  summary?: string;
  messages?: ConversationMessage[];
  created_at: string;
  updated_at?: string;
  duration_seconds?: number;
  tags?: string[];
};

export type Task = {
  id: string;
  title: string;
  description?: string | null;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  due_date?: string | null;
  google_task_id?: string | null;
  google_tasklist_id?: string | null;
  google_tasklist_title?: string | null;
  google_updated_at?: string | null;
  last_synced_at?: string | null;
  sync_status?: "local" | "synced" | "pending" | "failed";
  source?: "ring" | "google";
  sync_error?: string | null;
  updated_at?: string | null;
};

export type GoogleTaskList = {
  id: string;
  title: string;
  updated?: string | null;
  selected: boolean;
  is_default: boolean;
};

export type GoogleTasksSyncReport = {
  synced: boolean;
  synced_at: string;
  created_local: number;
  updated_local: number;
  deleted_local: number;
  pushed_google: number;
  conflicts: number;
  errors: string[];
  lists: GoogleTaskList[];
  tasks: Task[];
  migrated_count?: number;
};

export type Reminder = {
  id: string;
  title: string;
  body?: string;
  remind_at: string;
  status: "pending" | "sent" | "dismissed";
};

export type MemoryProfile = {
  people: string[];
  projects: string[];
  preferences: string[];
  recurring_topics: string[];
  facts: string[];
};

export type MemoryNode = {
  id: string;
  node_type: string;
  summary: string;
  payload: any;
  created_at: string;
};

export type Note = {
  id: string;
  title: string;
  content?: string;
  url?: string;
  created_time?: string;
  last_edited_time?: string;
};

