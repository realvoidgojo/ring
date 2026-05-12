"use client";

import { useEffect, useState } from "react";
import { TaskKanban } from "@/components/TaskKanban";
import { listTasks } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";

export default function TasksPage() {
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const userId = await getRealUserId() || MOCK_USER_ID;
      
      if (await isDemoUser()) {
        setTasks(MOCK_TASKS);
        setLoading(false);
        return;
      }

      try {
        const data = await listTasks(userId);
        setTasks(data);
      } catch (err) {
        console.error("Failed to load tasks:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  if (loading) return <div className="p-8 text-zinc-500">Loading tasks...</div>;

  return (
    <div className="space-y-6 max-w-6xl mx-auto p-4 md:p-8">
      <header className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-white">Workflow Board</h1>
        <p className="text-zinc-500 text-sm">Organize and track your action items.</p>
      </header>
      <TaskKanban initialTasks={tasks} />
    </div>
  );
}

