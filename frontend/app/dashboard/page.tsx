"use client";

import { useEffect, useState } from "react";
import { ConversationCard } from "@/components/ConversationCard";
import { listConversations, listReminders, listTasks } from "@/lib/api";
import { isDemoUser, getRealUserId, MOCK_USER_ID } from "@/lib/user";
import { MOCK_CONVERSATIONS, MOCK_TASKS, MOCK_REMINDERS } from "@/lib/demoData";
import { Conversation, Task, Reminder } from "@/lib/types";

export default function DashboardPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const userId = await getRealUserId() || MOCK_USER_ID;
      
      if (await isDemoUser()) {
        setConversations(MOCK_CONVERSATIONS);
        setTasks(MOCK_TASKS);
        setReminders(MOCK_REMINDERS);
        setLoading(false);
        return;
      }

      try {
        const [cData, tData, rData] = await Promise.all([
          listConversations(userId),
          listTasks(userId),
          listReminders(userId)
        ]);
        setConversations(cData);
        setTasks(tData);
        setReminders(rData);
      } catch (err) {
        console.error("Dashboard data load failed:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  if (loading) {
    return (
      <div className="p-8 max-w-6xl mx-auto text-zinc-500 animate-pulse font-sans">
        Initializing dashboard...
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-12 font-sans">
      <header className="space-y-1">
        <h1 className="text-4xl font-bold tracking-tighter text-white">Dashboard</h1>
        <p className="text-zinc-500 text-sm font-medium">Welcome back. Here&apos;s your neural overview.</p>
      </header>

      <div className="grid gap-12">
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em]">Recent conversations</h2>
            <div className="h-px flex-1 bg-white/5 ml-4" />
          </div>
          
          {conversations.length === 0 ? (
            <div className="h-40 border-2 border-dashed border-white/5 rounded-[32px] flex items-center justify-center text-zinc-600 italic text-sm">
              No recent conversations found.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {conversations.slice(0, 4).map((c) => (
                <ConversationCard key={c.id} conversation={c} />
              ))}
            </div>
          )}
        </section>

        <section className="grid gap-6 md:grid-cols-2">
          <div className="group p-10 bg-ringcard border border-ringborder/50 rounded-[40px] hover:bg-white/5 transition-all duration-500 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-ringaccent/5 blur-3xl -mr-16 -mt-16 group-hover:bg-ringaccent/10 transition-colors" />
            <h3 className="text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em] mb-6">Action Items</h3>
            <div className="flex items-end gap-4">
              <span className="text-6xl font-bold text-white leading-none tracking-tighter">
                {tasks.filter((t) => t.status !== "done").length}
              </span>
              <span className="text-xs font-bold text-ringaccent uppercase tracking-widest mb-1 bg-ringaccent/10 px-2 py-1 rounded">Pending</span>
            </div>
          </div>

          <div className="group p-10 bg-ringcard border border-ringborder/50 rounded-[40px] hover:bg-white/5 transition-all duration-500 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-ringaccent/5 blur-3xl -mr-16 -mt-16 group-hover:bg-ringaccent/10 transition-colors" />
            <h3 className="text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em] mb-6">Neural Alerts</h3>
            <div className="flex items-end gap-4">
              <span className="text-6xl font-bold text-white leading-none tracking-tighter">
                {reminders.filter((r) => r.status === "pending").length}
              </span>
              <span className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-1">Scheduled</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

