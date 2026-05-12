"use client";

import { useEffect, useState } from "react";
import { listReminders } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";
import { MOCK_REMINDERS } from "@/lib/demoData";

export default function RemindersPage() {
  const [reminders, setReminders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const userId = await getRealUserId() || MOCK_USER_ID;
      
      if (await isDemoUser()) {
        setReminders(MOCK_REMINDERS);
        setLoading(false);
        return;
      }

      try {
        const data = await listReminders(userId);
        setReminders(data);
      } catch (err) {
        console.error("Failed to load reminders:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  if (loading) return <div className="p-8 text-zinc-500">Loading reminders...</div>;

  return (
    <div className="space-y-6 max-w-4xl mx-auto p-4 md:p-8">
      <header className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-white">Reminders</h1>
        <p className="text-zinc-500 text-sm">Proactive alerts generated from your conversations.</p>
      </header>

      {reminders.length === 0 ? (
        <div className="h-40 border-2 border-dashed border-white/5 rounded-3xl flex items-center justify-center text-zinc-600 italic">
          No reminders found or failed to load.
        </div>
      ) : (
        <div className="grid gap-4">
          {reminders.map((r) => (
            <div key={r.id} className="group p-6 bg-ringcard border border-ringborder/50 rounded-3xl hover:bg-white/5 transition-all duration-300">
              <div className="flex justify-between items-start mb-2">
                <p className="font-bold text-white text-lg">{r.title}</p>
                <span className={`px-2 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  r.status === 'pending' ? 'bg-teal-500/10 text-teal-500' : 'bg-zinc-800 text-zinc-500'
                }`}>
                  {r.status}
                </span>
              </div>
              <p className="text-xs font-bold text-zinc-500 uppercase tracking-widest mb-3">
                {new Date(r.remind_at).toLocaleString(undefined, { 
                  weekday: 'short', 
                  month: 'short', 
                  day: 'numeric', 
                  hour: '2-digit', 
                  minute: '2-digit' 
                })}
              </p>
              {r.body && <p className="text-zinc-400 text-sm leading-relaxed">{r.body}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

