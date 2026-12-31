"use client";

import { useCallback, useEffect, useState } from "react";
import { TaskKanban } from "@/components/TaskKanban";
import { getGoogleStatus, listTasks, syncGoogleTasks } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";
import type { GoogleTaskList, Task } from "@/lib/types";

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [lists, setLists] = useState<GoogleTaskList[]>([]);
  const [tasksEnabled, setTasksEnabled] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    const userId = (await getRealUserId()) || MOCK_USER_ID;

    if (await isDemoUser()) {
      setTasks(MOCK_TASKS);
      setLoading(false);
      return;
    }

    try {
      const [data, gStatus] = await Promise.all([listTasks(userId), getGoogleStatus(userId)]);
      setTasks(data);
      const enabled = Boolean(gStatus?.connected && gStatus?.enabled_tasks);
      setTasksEnabled(enabled);
      setLastSyncedAt(gStatus?.tasks_last_synced_at || null);
      if (enabled) {
        try {
          const report = await syncGoogleTasks();
          setTasks(report.tasks || []);
          setLists(report.lists || []);
          setLastSyncedAt(report.synced_at || null);
        } catch (err: any) {
          setSyncError(err?.detail || err?.message || "Could not synchronize with Google Tasks.");
        }
      }
    } catch (err) {
      console.error("Failed to load tasks:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (loading) return <div className="p-8 text-zinc-500">Loading tasks...</div>;

  return (
    <div className="space-y-6 max-w-6xl mx-auto p-4 md:p-8">
      <header className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-white">Workflow Board</h1>
        <p className="text-zinc-500 text-sm">Organize and track your action items.</p>
      </header>
      <TaskKanban
        initialTasks={tasks}
        tasksEnabled={tasksEnabled}
        initialLists={lists}
        initialLastSyncedAt={lastSyncedAt}
        initialSyncError={syncError}
        onRefreshTasks={loadAll}
      />
    </div>
  );
}
