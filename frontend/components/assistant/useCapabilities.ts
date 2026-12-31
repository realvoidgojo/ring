"use client";

import { useEffect, useState } from "react";
import { getAssistantCapabilities } from "@/lib/api";
import type { AssistantCapabilities } from "@/lib/types";

const DEFAULT_CAPABILITIES: AssistantCapabilities = {
  google_connected: false,
  integrations: { mail: false, calendar: false, drive: false, tasks: false },
  actions: [
    { action: "task_create", label: "Add task", category: "personal", prompt: "Add a task to ", available: true },
    { action: "reminder_create", label: "Set reminder", category: "personal", prompt: "Remind me to ", available: true },
    { action: "memory_save", label: "Save note", category: "personal", prompt: "Remember that ", available: true },
  ],
};

export function useCapabilities(demo: boolean) {
  const [capabilities, setCapabilities] = useState<AssistantCapabilities>(DEFAULT_CAPABILITIES);

  useEffect(() => {
    if (demo) return;
    let active = true;
    void getAssistantCapabilities()
      .then((data) => {
        if (active && data && Array.isArray(data.actions)) {
          setCapabilities(data);
        }
      })
      .catch(() => {
        /* Keep default personal capabilities when offline or unauthenticated. */
      });
    return () => {
      active = false;
    };
  }, [demo]);

  return capabilities;
}
