"use client";

import { useCallback, useEffect, useState } from "react";
import { TaskKanban } from "@/components/TaskKanban";
import { getGoogleStatus, getGoogleTaskLists, listTasks, syncGoogleTasks } from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";
import type { GoogleTaskList, Task } from "@/lib/types";

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [lists, setLists] = useState<GoogleTaskList[]>([]);
  const [tasksEnabled, setTasksEnabled] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async (runSync = true) => {
    if (await isDemoUser()) {
      setTasks(MOCK_TASKS);
      setTasksEnabled(false);
      setLoading(false);
      return;
    }

    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      const [localTasks, gStatus] = await Promise.all([
        listTasks(userId),
        getGoogleStatus(userId),
      ]);
      setTasks(localTasks);
      const enabled = Boolean(gStatus?.connected && gStatus?.enabled_tasks);
      setTasksEnabled(enabled);
      setLastSyncedAt(gStatus?.tasks_last_synced_at || null);
      setSyncError(gStatus?.tasks_last_sync_error || null);

      if (enabled) {
        if (runSync) {
          try {
            const report = await syncGoogleTasks();
            setTasks(report.tasks || []);
            setLists(report.lists || []);
            setLastSyncedAt(report.synced_at || null);
            setSyncError(report.errors?.[0] || null);
          } catch (err: any) {
            setSyncError(err?.detail || err?.message || "Could not synchronize with Google Tasks.");
            try {
              const listState = await getGoogleTaskLists();
              setLists(listState.lists || []);
            } catch {
              /* Keep existing tasks visible offline. */
            }
          }
        } else {
          try {
            const listState = await getGoogleTaskLists();
            setLists(listState.lists || []);
          } catch {
            /* Keep existing tasks visible. */
          }
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading tasks…</div>;
  }

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-8 space-y-6 font-sans">
      <h1 className="text-2xl font-semibold tracking-tight text-white">Tasks</h1>
      <TaskKanban
        initialTasks={tasks}
        tasksEnabled={tasksEnabled}
        initialLists={lists}
        initialLastSyncedAt={lastSyncedAt}
        initialSyncError={syncError}
        onRefreshTasks={() => loadAll(true)}
      />
    </div>
  );
}
