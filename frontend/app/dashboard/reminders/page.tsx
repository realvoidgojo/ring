"use client";

import { useEffect, useState } from "react";
import { Bell, Calendar, CheckCircle2, Clock, Trash2 } from "lucide-react";
import { clearReminders, deleteReminder, listReminders } from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";
import { MOCK_REMINDERS } from "@/lib/demoData";

export default function RemindersPage() {
  const [reminders, setReminders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    async function loadData() {
      if (await isDemoUser()) {
        setReminders(MOCK_REMINDERS || []);
        setLoading(false);
        return;
      }
      try {
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const data = await listReminders(userId);
        setReminders(data);
      } catch (err) {
        console.error("Failed to load reminders", err);
      } finally {
        setLoading(false);
      }
    }
    void loadData();
  }, []);

  const handleClearAll = async () => {
    if (await isDemoUser()) {
      setReminders([]);
      setConfirmClear(false);
      return;
    }
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      await clearReminders(userId);
      setReminders([]);
    } catch (err) {
      console.error("Failed to clear reminders", err);
    } finally {
      setConfirmClear(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (await isDemoUser()) {
      setReminders((prev) => prev.filter((r) => r.id !== id));
      return;
    }
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      await deleteReminder(userId, id);
      setReminders((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      console.error("Failed to delete reminder", err);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading reminders…</div>;
  }

  const upcoming = reminders
    .filter((r) => r.status === "pending")
    .sort((a, b) => new Date(a.remind_at).getTime() - new Date(b.remind_at).getTime());
  const completed = reminders
    .filter((r) => r.status !== "pending")
    .sort((a, b) => new Date(b.remind_at).getTime() - new Date(a.remind_at).getTime());

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-8 space-y-8 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Reminders</h1>

        {reminders.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/30 transition-colors duration-150"
                >
                  Confirm clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-red-500/40 hover:text-red-300 transition-colors duration-150"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear all
              </button>
            )}
          </div>
        )}
      </div>

      <section className="space-y-4">
        <h2 className="text-sm font-medium text-zinc-300">Upcoming ({upcoming.length})</h2>
        {upcoming.length === 0 ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-8 text-center space-y-2">
            <Bell className="mx-auto h-6 w-6 text-zinc-500" />
            <p className="text-sm font-medium text-zinc-200">No upcoming reminders</p>
            <p className="text-xs text-zinc-400">
              Ask Ring to remind you during a chat and save the conversation to memory.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {upcoming.map((reminder) => (
              <div
                key={reminder.id}
                className="group rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-medium text-white">{reminder.title}</h3>
                    {reminder.body && (
                      <p className="text-xs text-zinc-400 line-clamp-2">{reminder.body}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(reminder.id)}
                    aria-label={`Delete ${reminder.title}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:bg-zinc-800 hover:text-red-400 transition-colors duration-150"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5" />
                    {new Date(reminder.remind_at).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    {new Date(reminder.remind_at).toLocaleTimeString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {completed.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-zinc-400">History ({completed.length})</h2>
          <div className="divide-y divide-zinc-800 rounded-2xl border border-zinc-800 bg-zinc-900/40">
            {completed.map((reminder) => (
              <div
                key={reminder.id}
                className="group flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-zinc-500" />
                  <div className="min-w-0">
                    <p className="truncate text-sm text-zinc-200">{reminder.title}</p>
                    <p className="text-xs text-zinc-500">
                      {new Date(reminder.remind_at).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(reminder.id)}
                  aria-label={`Delete ${reminder.title}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:bg-zinc-800 hover:text-red-400 transition-colors duration-150"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
