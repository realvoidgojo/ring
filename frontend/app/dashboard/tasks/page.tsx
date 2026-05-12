"use client";

import { useEffect, useState } from "react";
import { TaskKanban } from "@/components/TaskKanban";
import { listTasks } from "@/lib/api";
import { isDemoUser, getRealUserId, MOCK_USER_ID } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";
import { Task } from "@/lib/types";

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
        const userId = await getRealUserId() || MOCK_USER_ID;
        const data = await listTasks(userId);
        setTasks(data);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  if (loading) {
    return <div className="p-8 text-zinc-500">Loading tasks...</div>;
  }
  return (
    <div className="p-4 md:p-8 space-y-8 font-sans">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-zinc-100">Workflow</h1>
        <p className="text-zinc-400">Manage tasks and action items extracted from your conversations.</p>
      </div>
      
      <TaskKanban initialTasks={tasks} />
    </div>
  );
}
