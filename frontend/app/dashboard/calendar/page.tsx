"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  Mail,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import {
  listCalendarEvents,
  listReminders,
  listTasks,
  patchTask,
  scheduleEvent,
  sendBriefEmail,
} from "@/lib/api";
import { MOCK_REMINDERS, MOCK_TASKS } from "@/lib/demoData";
import type { Reminder, Task } from "@/lib/types";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function eventDateKey(ev: any): string | null {
  const raw = ev?.start?.dateTime || ev?.start?.date;
  if (!raw || typeof raw !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : toLocalDateKey(parsed);
}

function formatEventTime(ev: any): string {
  const raw = ev?.start?.dateTime;
  if (!raw) return "All day";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "All day";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function buildMonthGrid(year: number, month: number): Date[] {
  const firstOfMonth = new Date(year, month, 1);
  const startDay = firstOfMonth.getDay();
  const gridStart = new Date(year, month, 1 - startDay);
  const cells: Date[] = [];
  for (let i = 0; i < 42; i++) {
    cells.push(new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i));
  }
  return cells;
}

export default function CalendarPage() {
  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => toLocalDateKey(today), [today]);

  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>({
    year: today.getFullYear(),
    month: today.getMonth(),
  });
  const [selectedKey, setSelectedKey] = useState<string>(todayKey);

  const [events, setEvents] = useState<any[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [evSummary, setEvSummary] = useState("");
  const [evDate, setEvDate] = useState(todayKey);
  const [evAllDay, setEvAllDay] = useState(false);
  const [evStart, setEvStart] = useState("09:00");
  const [evEnd, setEvEnd] = useState("10:00");
  const [evDescription, setEvDescription] = useState("");
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [createError, setCreateError] = useState("");

  const gridDays = useMemo(
    () => buildMonthGrid(viewMonth.year, viewMonth.month),
    [viewMonth.month, viewMonth.year]
  );

  const loadMonthData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(false);

      const rangeStart = new Date(viewMonth.year, viewMonth.month, -6, 0, 0, 0);
      const rangeEnd = new Date(viewMonth.year, viewMonth.month + 1, 7, 23, 59, 59);

      try {
        if (await isDemoUser()) {
          const t1 = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 10, 0);
          const t2 = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 14, 0);
          setEvents([
            {
              id: "demo-ev-1",
              summary: "Team Standup",
              start: { dateTime: t1.toISOString() },
              end: { dateTime: new Date(t1.getTime() + 3600000).toISOString() },
            },
            {
              id: "demo-ev-2",
              summary: "Project Review",
              start: { dateTime: t2.toISOString() },
              end: { dateTime: new Date(t2.getTime() + 3600000).toISOString() },
            },
          ]);
          setTasks(MOCK_TASKS);
          setReminders(MOCK_REMINDERS);
          setDisconnected(false);
          return;
        }

        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const [calRes, taskRes, remRes] = await Promise.all([
          listCalendarEvents(userId, {
            time_min: rangeStart.toISOString(),
            time_max: rangeEnd.toISOString(),
            max_results: 150,
          }).catch((err) => ({ __failed: true, err })),
          listTasks(userId).catch(() => [] as Task[]),
          listReminders(userId).catch(() => [] as Reminder[]),
        ]);

        if ("__failed" in calRes) {
          setError(true);
          setEvents([]);
        } else {
          setDisconnected(calRes?.connected === false);
          setEvents(calRes?.events || []);
        }
        setTasks(Array.isArray(taskRes) ? taskRes : []);
        setReminders(Array.isArray(remRes) ? remRes : []);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [today, viewMonth.month, viewMonth.year]
  );

  useEffect(() => {
    void loadMonthData(false);
  }, [loadMonthData]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const ev of events) {
      const k = eventDateKey(ev);
      if (!k) continue;
      const list = map.get(k) || [];
      list.push(ev);
      map.set(k, list);
    }
    return map;
  }, [events]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.due_date) continue;
      const list = map.get(t.due_date) || [];
      list.push(t);
      map.set(t.due_date, list);
    }
    return map;
  }, [tasks]);

  const remindersByDay = useMemo(() => {
    const map = new Map<string, Reminder[]>();
    for (const r of reminders) {
      if (r.status !== "pending") continue;
      const d = new Date(r.remind_at);
      if (Number.isNaN(d.getTime())) continue;
      const k = toLocalDateKey(d);
      const list = map.get(k) || [];
      list.push(r);
      map.set(k, list);
    }
    return map;
  }, [reminders]);

  const selectedDateObj = useMemo(() => {
    const [y, m, d] = selectedKey.split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }, [selectedKey]);

  const selectedEvents = eventsByDay.get(selectedKey) || [];
  const selectedTasks = tasksByDay.get(selectedKey) || [];
  const selectedReminders = remindersByDay.get(selectedKey) || [];

  const monthLabel = new Date(viewMonth.year, viewMonth.month, 1).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  const shiftMonth = (delta: number) => {
    setViewMonth((cur) => {
      const next = new Date(cur.year, cur.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const jumpToday = () => {
    setViewMonth({ year: today.getFullYear(), month: today.getMonth() });
    setSelectedKey(todayKey);
  };

  const handleToggleTask = async (task: Task) => {
    const nextStatus: Task["status"] = task.status === "done" ? "todo" : "done";
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    if (await isDemoUser()) return;
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      const updated = await patchTask(userId, task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
    } catch {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
    }
  };

  const handleSendBrief = async (e: any) => {
    setSendingId(e.id);
    setNotice(null);
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      const attendees = (e.attendees || []).map((a: any) => a.email).filter(Boolean);
      await sendBriefEmail(userId, {
        event_id: e.id,
        summary: e.summary,
        attendees,
      });
      setNotice(`Brief sent for ${e.summary}.`);
    } catch (err: any) {
      setNotice(err?.message || "Could not send summary.");
    } finally {
      setSendingId(null);
    }
  };

  const openNewEvent = () => {
    setEvSummary("");
    setEvDate(selectedKey);
    setEvAllDay(false);
    setEvStart("09:00");
    setEvEnd("10:00");
    setEvDescription("");
    setCreateError("");
    setCreateOpen(true);
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const summary = evSummary.trim();
    if (!summary) {
      setCreateError("Event title is required.");
      return;
    }
    setCreatingEvent(true);
    setCreateError("");
    try {
      if (await isDemoUser()) {
        const startIso = evAllDay ? evDate : `${evDate}T${evStart}:00`;
        const endIso = evAllDay ? evDate : `${evDate}T${evEnd}:00`;
        setEvents((prev) => [
          ...prev,
          {
            id: `demo-ev-${Date.now()}`,
            summary,
            description: evDescription.trim(),
            start: evAllDay ? { date: startIso } : { dateTime: startIso },
            end: evAllDay ? { date: endIso } : { dateTime: endIso },
          },
        ]);
        setSelectedKey(evDate);
        setCreateOpen(false);
        return;
      }

      const userId = (await getRealUserId()) || MOCK_USER_ID;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const startTime = evAllDay ? evDate : new Date(`${evDate}T${evStart}:00`).toISOString();
      const endTime = evAllDay ? undefined : new Date(`${evDate}T${evEnd}:00`).toISOString();

      if (!evAllDay && endTime && Date.parse(endTime) <= Date.parse(startTime)) {
        setCreateError("End time must be after start time.");
        setCreatingEvent(false);
        return;
      }

      await scheduleEvent(userId, {
        summary,
        start_time: startTime,
        end_time: endTime,
        description: evDescription.trim(),
        timezone_str: tz,
      });
      setSelectedKey(evDate);
      setCreateOpen(false);
      await loadMonthData(true);
    } catch (err: any) {
      setCreateError(err?.detail || err?.message || "Could not create calendar event.");
    } finally {
      setCreatingEvent(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading calendar…</div>;
  }

  return (
    <div className="mx-auto max-w-6xl p-4 md:p-8 space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Calendar</h1>
          <span className="text-sm text-zinc-400">{monthLabel}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900/60 p-0.5">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={jumpToday}
              className="rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadMonthData(true)}
            aria-label="Refresh calendar"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-800 text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          {!disconnected && (
            <button
              type="button"
              onClick={openNewEvent}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-ringaccent px-3.5 text-xs font-semibold text-black hover:opacity-90 transition-opacity"
            >
              <Plus className="h-3.5 w-3.5" />
              New event
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs text-zinc-200">
          {notice}
        </div>
      )}

      {disconnected && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-2.5 text-xs text-zinc-300">
          <span>Connect Google Calendar in Apps to see and schedule your events here.</span>
          <Link href="/dashboard/apps" className="font-medium text-ringaccent underline underline-offset-2">
            Open Apps
          </Link>
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span role="alert">Couldn’t load Google Calendar events.</span>
          <button
            type="button"
            onClick={() => void loadMonthData(true)}
            className="font-medium underline underline-offset-2 hover:text-white"
          >
            Try again
          </button>
        </div>
      )}

      {/* Main Split: Month Grid + Selected Day Agenda */}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* Month Grid */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 overflow-hidden">
          <div className="grid grid-cols-7 border-b border-zinc-800 bg-zinc-900/70">
            {WEEKDAYS.map((day) => (
              <div key={day} className="py-2.5 text-center text-[11px] font-medium text-zinc-400">
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {gridDays.map((day, idx) => {
              const key = toLocalDateKey(day);
              const inMonth = day.getMonth() === viewMonth.month;
              const isToday = key === todayKey;
              const isSelected = key === selectedKey;
              const dayEvents = eventsByDay.get(key) || [];
              const dayTasks = tasksByDay.get(key) || [];
              const dayReminders = remindersByDay.get(key) || [];
              const openTaskCount = dayTasks.filter((t) => t.status !== "done").length;

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedKey(key)}
                  className={`min-h-[76px] md:min-h-[96px] border-b border-r border-zinc-800/70 p-1.5 md:p-2 text-left align-top transition-colors flex flex-col gap-1 ${
                    idx % 7 === 6 ? "border-r-0" : ""
                  } ${
                    isSelected
                      ? "bg-zinc-800/70"
                      : "hover:bg-zinc-900/80"
                  } ${!inMonth ? "opacity-40" : ""}`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
                        isToday
                          ? "bg-ringaccent text-black font-semibold"
                          : isSelected
                            ? "text-white"
                            : "text-zinc-300"
                      }`}
                    >
                      {day.getDate()}
                    </span>

                    <div className="flex items-center gap-1 md:hidden">
                      {dayEvents.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-ringaccent" />}
                      {openTaskCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />}
                      {dayReminders.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                    </div>
                  </div>

                  <div className="hidden md:flex flex-col gap-0.5 min-w-0">
                    {dayEvents.slice(0, 2).map((ev) => (
                      <div
                        key={ev.id}
                        className="truncate rounded px-1.5 py-0.5 text-[10px] font-medium bg-ringaccent/15 text-ringaccent"
                      >
                        {ev.summary || "Event"}
                      </div>
                    ))}
                    {openTaskCount > 0 && (
                      <div className="truncate rounded px-1.5 py-0.5 text-[10px] bg-zinc-800 text-zinc-300">
                        {openTaskCount} {openTaskCount === 1 ? "task" : "tasks"}
                      </div>
                    )}
                    {dayReminders.length > 0 && (
                      <div className="truncate rounded px-1.5 py-0.5 text-[10px] bg-amber-500/15 text-amber-300">
                        {dayReminders.length} {dayReminders.length === 1 ? "reminder" : "reminders"}
                      </div>
                    )}
                    {dayEvents.length > 2 && (
                      <span className="px-1 text-[10px] text-zinc-500">+{dayEvents.length - 2} more</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Day Agenda */}
        <aside className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-5 h-fit">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-white">
                {selectedKey === todayKey
                  ? "Today"
                  : selectedDateObj.toLocaleDateString(undefined, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
              </h2>
              <p className="text-xs text-zinc-500">
                {selectedEvents.length} events · {selectedTasks.length} tasks
              </p>
            </div>
            {!disconnected && (
              <button
                type="button"
                onClick={openNewEvent}
                className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                + Event
              </button>
            )}
          </div>

          {selectedEvents.length === 0 && selectedTasks.length === 0 && selectedReminders.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-500">Nothing scheduled for this day.</p>
          ) : (
            <div className="space-y-4">
              {selectedEvents.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    <CalendarIcon className="h-3.5 w-3.5 text-ringaccent" />
                    Events
                  </div>
                  {selectedEvents.map((ev) => {
                    const isSending = sendingId === ev.id;
                    return (
                      <div key={ev.id} className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 space-y-2">
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium text-white">{ev.summary || "Untitled event"}</p>
                          <p className="inline-flex items-center gap-1 text-xs text-zinc-400">
                            <Clock className="h-3 w-3" />
                            {formatEventTime(ev)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => void handleSendBrief(ev)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent disabled:opacity-50"
                          >
                            <Mail className="h-3 w-3" />
                            {isSending ? "Sending…" : "Email brief"}
                          </button>
                          {ev.htmlLink && (
                            <a
                              href={ev.htmlLink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                            >
                              Open
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedTasks.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-zinc-400">Tasks due</div>
                  <div className="space-y-1.5">
                    {selectedTasks.map((task) => {
                      const done = task.status === "done";
                      return (
                        <div
                          key={task.id}
                          className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => void handleToggleTask(task)}
                            aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                              done ? "bg-ringaccent text-black" : "text-zinc-500 hover:text-ringaccent"
                            }`}
                          >
                            {done ? <Check className="h-3 w-3 stroke-[2.5]" /> : <Circle className="h-4 w-4" />}
                          </button>
                          <span className={`text-xs leading-snug ${done ? "line-through text-zinc-500" : "text-zinc-200"}`}>
                            {task.title}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedReminders.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    <Bell className="h-3.5 w-3.5 text-amber-400" />
                    Reminders
                  </div>
                  <div className="space-y-1.5">
                    {selectedReminders.map((r) => (
                      <div
                        key={r.id}
                        className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2 space-y-0.5"
                      >
                        <p className="text-xs font-medium text-zinc-200">{r.title}</p>
                        <p className="text-[11px] text-zinc-400">
                          {new Date(r.remind_at).toLocaleTimeString(undefined, {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Create Event Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="event-modal-title"
          onKeyDown={(e) => {
            if (e.key === "Escape") setCreateOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="event-modal-title" className="text-base font-semibold text-white">
                New event
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateEvent} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="ev-summary" className="block text-xs font-medium text-zinc-400">
                  Title
                </label>
                <input
                  id="ev-summary"
                  type="text"
                  autoFocus
                  value={evSummary}
                  onChange={(e) => setEvSummary(e.target.value)}
                  placeholder="Gym session"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1 space-y-1">
                  <label htmlFor="ev-date" className="block text-xs font-medium text-zinc-400">
                    Date
                  </label>
                  <input
                    id="ev-date"
                    type="date"
                    value={evDate}
                    onChange={(e) => setEvDate(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                  />
                </div>
                <label className="mt-5 inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={evAllDay}
                    onChange={(e) => setEvAllDay(e.target.checked)}
                    className="accent-ringaccent"
                  />
                  All day
                </label>
              </div>

              {!evAllDay && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="ev-start" className="block text-xs font-medium text-zinc-400">
                      Start
                    </label>
                    <input
                      id="ev-start"
                      type="time"
                      value={evStart}
                      onChange={(e) => setEvStart(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ev-end" className="block text-xs font-medium text-zinc-400">
                      End
                    </label>
                    <input
                      id="ev-end"
                      type="time"
                      value={evEnd}
                      onChange={(e) => setEvEnd(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="ev-desc" className="block text-xs font-medium text-zinc-400">
                  Notes
                </label>
                <textarea
                  id="ev-desc"
                  rows={2}
                  value={evDescription}
                  onChange={(e) => setEvDescription(e.target.value)}
                  placeholder="Optional details…"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingEvent}
                  className="rounded-xl bg-ringaccent px-4 py-2 text-xs font-semibold text-black hover:opacity-90 disabled:opacity-50"
                >
                  {creatingEvent ? "Saving…" : "Create event"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
