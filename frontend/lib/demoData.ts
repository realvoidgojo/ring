import type { Conversation, Task, Reminder } from "./types";

export const MOCK_CONVERSATIONS: Conversation[] = [
  {
    id: "demo-1",
    user_id: "demo",
    transcript: "I had a great day today! I finished the presentation for the board meeting and even had time for a quick run in the evening. I feel accomplished and energetic.",
    summary: "Reflections on a productive day",
    duration_seconds: 120,
    created_at: new Date(Date.now() - 3600000).toISOString(),
    tags: ["reflection", "productivity"]
  },
  {
    id: "demo-2",
    user_id: "demo",
    transcript: "Feeling a bit overwhelmed with the new project requirements. I need to break down the tasks into smaller chunks and delegate some of the research work.",
    summary: "Managing project stress",
    duration_seconds: 90,
    created_at: new Date(Date.now() - 86400000).toISOString(),
    tags: ["work", "planning"]
  },
  {
    id: "demo-3",
    user_id: "demo",
    transcript: "Notes from the brainstorming session: focus on user experience, simplify the onboarding flow, and add a more personalized greeting for returning users.",
    summary: "Product brainstorming session",
    duration_seconds: 300,
    created_at: new Date(Date.now() - 172800000).toISOString(),
    tags: ["ideas", "product"]
  }
];

export const MOCK_TASKS: Task[] = [
  {
    id: "task-1",
    title: "Update board presentation",
    description: "Incorporate the latest feedback from the design team.",
    status: "done",
    priority: "high",
    due_date: new Date().toISOString().split("T")[0]
  },
  {
    id: "task-2",
    title: "Draft project proposal",
    description: "Outline the key objectives and timeline for V2.",
    status: "in_progress",
    priority: "medium",
    due_date: new Date(Date.now() + 86400000).toISOString().split("T")[0]
  }
];

export const MOCK_REMINDERS: Reminder[] = [
  {
    id: "rem-1",
    title: "Review quarterly roadmap",
    body: "Go through the Q3 priorities discussed in today's sync.",
    remind_at: new Date(Date.now() + 3600000).toISOString(),
    status: "pending"
  },
  {
    id: "rem-2",
    title: "Follow up with Sarah",
    body: "Check if she received the design specs.",
    remind_at: new Date(Date.now() + 86400000).toISOString(),
    status: "pending"
  },
  {
    id: "rem-3",
    title: "Weekly team check-in",
    remind_at: new Date(Date.now() - 3600000 * 24).toISOString(),
    status: "sent"
  }
];
