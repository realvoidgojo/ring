"use client";

import { useEffect, useState } from "react";
import { TaskKanban } from "@/components/TaskKanban";
import { listTasks } from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";
import type { Task } from "@/lib/types";

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      if (await isDemoUser()) {
        setTasks(MOCK_TASKS);
        setLoading(false);
        return;
      }

      try {
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const data = await listTasks(userId);
        setTasks(data);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading tasks…</div>;
  }

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-8 space-y-6 font-sans">
      <h1 className="text-2xl font-semibold tracking-tight text-white">Tasks</h1>
      <TaskKanban initialTasks={tasks} />
    </div>
  );
}
