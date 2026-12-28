"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Calendar as CalendarIcon, Clock, ExternalLink } from "lucide-react";
import { listCalendarEvents, sendBriefEmail } from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";

export default function CalendarPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [disconnected, setDisconnected] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(false);
      try {
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        if (await isDemoUser()) {
          if (!active) return;
          const today = new Date();
          const later = new Date(today.getTime() + 2 * 60 * 60 * 1000);
          const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
          setEvents([
            {
              id: "1",
              summary: "Team Standup",
              start: { dateTime: today.toISOString() },
              end: { dateTime: later.toISOString() },
            },
            {
              id: "2",
              summary: "Project Review",
              start: { dateTime: tomorrow.toISOString() },
              end: { dateTime: new Date(tomorrow.getTime() + 60 * 60 * 1000).toISOString() },
            },
          ]);
          return;
        }

        const data = await listCalendarEvents(userId);
        if (!active) return;
        setDisconnected(data?.connected === false);
        setEvents(data?.events || []);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt]);

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading calendar…</div>;
  }

  const now = new Date();
  const endOfWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const isSameDay = (d: Date, ref: Date) =>
    d.getDate() === ref.getDate() &&
    d.getMonth() === ref.getMonth() &&
    d.getFullYear() === ref.getFullYear();

  const todayEvents = events.filter((e) =>
    isSameDay(new Date(e.start.dateTime || e.start.date), now)
  );
  const weekEvents = events.filter((e) => {
    const d = new Date(e.start.dateTime || e.start.date);
    return d > now && d < endOfWeek && !isSameDay(d, now);
  });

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
      setNotice(`Summary sent for ${e.summary}.`);
    } catch (err: any) {
      setNotice(err?.message || "Could not send summary.");
    } finally {
      setSendingId(null);
    }
  };

  const renderEvent = (e: any) => {
    const d = new Date(e.start.dateTime || e.start.date);
    const timeStr = e.start.dateTime
      ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
      : "All day";
    const isSending = sendingId === e.id;

    return (
      <div
        key={e.id}
        className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-medium text-white">{e.summary}</h3>
            <div className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Clock className="h-3.5 w-3.5" />
              {timeStr}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSendBrief(e)}
            disabled={isSending}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent transition-colors duration-150 disabled:opacity-50"
          >
            {isSending ? "Sending…" : "Email brief"}
          </button>
        </div>

        {e.htmlLink && (
          <div className="border-t border-zinc-800/80 pt-2">
            <a
              href={e.htmlLink}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white transition-colors duration-150"
            >
              Open in Calendar
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-8 md:space-y-6 font-sans">
      <h1 className="sr-only md:not-sr-only md:text-2xl font-semibold tracking-tight text-white">Calendar</h1>

      {notice && (
        <div className="mb-6 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs text-zinc-200">
          {notice}
        </div>
      )}

      {error ? (
        <div className="space-y-3 text-sm text-zinc-300">
          <p role="alert">Couldn’t load calendar events.</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}
            className="rounded-lg border border-zinc-700 px-4 py-2 font-medium text-white hover:bg-zinc-800">
            Try again
          </button>
        </div>
      ) : disconnected ? (
        <div className="space-y-4 text-sm text-zinc-300">
          <p role="status">Connect Google Calendar in Apps to see your upcoming events.</p>
          <Link href="/dashboard/apps"
            className="inline-flex rounded-lg bg-white px-4 py-2 font-medium text-zinc-950 hover:bg-zinc-200 focus-visible:outline-offset-4">
            Open Apps
          </Link>
        </div>
      ) : (
        <div className="grid gap-8 md:grid-cols-2">
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-medium text-zinc-300">
              <CalendarIcon className="h-4 w-4 text-zinc-400" />
              Today
            </h2>
            {todayEvents.length > 0 ? (
              <div className="space-y-3">{todayEvents.map(renderEvent)}</div>
            ) : (
              <p className="text-sm text-zinc-500">No events today.</p>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-medium text-zinc-300">
              <Clock className="h-4 w-4 text-zinc-400" />
              Next 7 days
            </h2>
            {weekEvents.length > 0 ? (
              <div className="space-y-3">{weekEvents.map(renderEvent)}</div>
            ) : (
              <p className="text-sm text-zinc-500">No upcoming events.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
