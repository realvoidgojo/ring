"use client";

import { useEffect, useState } from "react";
import { listCalendarEvents, sendBriefEmail } from "@/lib/api";
import { Calendar as CalendarIcon, Clock, Video } from "lucide-react";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";

export default function CalendarPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const userId = await getRealUserId() || MOCK_USER_ID;
        if (await isDemoUser()) {
          // Add demo events
          const today = new Date();
          const later = new Date(today.getTime() + 2 * 60 * 60 * 1000);
          const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
          setEvents([
            { id: "1", summary: "Team Standup", start: { dateTime: today.toISOString() }, end: { dateTime: later.toISOString() } },
            { id: "2", summary: "Project Review", start: { dateTime: tomorrow.toISOString() }, end: { dateTime: new Date(tomorrow.getTime() + 60*60*1000).toISOString() } },
          ]);
          setLoading(false);
          return;
        }

        const data = await listCalendarEvents(userId);
        if (data && data.events) {
          setEvents(data.events);
        } else {
          setEvents([]);
        }
      } catch (err: any) {
        setError(err.message || "Failed to load calendar");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const [sendingId, setSendingId] = useState<string | null>(null);

  if (loading) {
    return <div className="p-8 text-zinc-500 animate-pulse font-sans">Loading Calendar...</div>;
  }

  const now = new Date();
  const endOfWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const todayEvents = events.filter((e) => {
    const d = new Date(e.start.dateTime || e.start.date);
    return d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });

  const weekEvents = events.filter((e) => {
    const d = new Date(e.start.dateTime || e.start.date);
    return d > now && d < endOfWeek && !(d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear());
  });

  const handleSendBrief = async (e: any) => {
    setSendingId(e.id);
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      const attendees = (e.attendees || []).map((a: any) => a.email).filter(Boolean);
      await sendBriefEmail(userId, {
        event_id: e.id,
        summary: e.summary,
        attendees: attendees
      });
      alert(`Brief sent for: ${e.summary}`);
    } catch (err: any) {
      alert(`Failed to send brief: ${err.message}`);
    } finally {
      setSendingId(null);
    }
  };

  const renderEvent = (e: any) => {
    const d = new Date(e.start.dateTime || e.start.date);
    const timeStr = e.start.dateTime ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : 'All Day';
    const isSending = sendingId === e.id;

    return (
      <div key={e.id} className="bg-ringcard border border-ringborder/50 p-6 rounded-2xl flex flex-col gap-4 hover:bg-white/5 transition-all group">
        <div className="flex justify-between items-start">
          <div className="space-y-1">
            <h3 className="text-zinc-100 font-bold text-lg">{e.summary}</h3>
            <div className="flex items-center gap-2 text-xs text-zinc-500">
               <Clock className="w-3 h-3" />
               {timeStr}
            </div>
          </div>
          <button 
            onClick={() => handleSendBrief(e)}
            disabled={isSending}
            className={`px-4 py-2 rounded-full text-[10px] font-bold uppercase tracking-widest transition-all ${
              isSending 
              ? "bg-zinc-800 text-zinc-500 cursor-not-allowed" 
              : "bg-ringaccent/10 text-ringaccent hover:bg-ringaccent hover:text-black border border-ringaccent/20"
            }`}
          >
            {isSending ? "Sending..." : "Mail Summary"}
          </button>
        </div>
        
        <div className="flex items-center gap-4 pt-2 border-t border-white/5">
          {e.htmlLink && (
            <a href={e.htmlLink} target="_blank" rel="noreferrer" className="text-[10px] font-bold uppercase tracking-widest text-zinc-600 hover:text-white transition-colors">
              Calendar Link
            </a>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-12 font-sans">
      <header className="space-y-1">
        <h1 className="text-4xl font-bold tracking-tighter text-white">Calendar</h1>
        <p className="text-zinc-500 text-sm font-medium">Your upcoming schedule.</p>
      </header>

      {error ? (
        <div className="text-red-500">{error}</div>
      ) : (
        <div className="grid gap-12 md:grid-cols-2">
          <section className="space-y-6">
            <h2 className="text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em] flex items-center gap-2">
              <CalendarIcon className="w-4 h-4" /> Today
            </h2>
            <div className="space-y-4">
              {todayEvents.length > 0 ? todayEvents.map(renderEvent) : <div className="text-zinc-600 text-sm italic">No events today.</div>}
            </div>
          </section>

          <section className="space-y-6">
            <h2 className="text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em] flex items-center gap-2">
              <Clock className="w-4 h-4" /> Next 7 Days
            </h2>
            <div className="space-y-4">
              {weekEvents.length > 0 ? weekEvents.map(renderEvent) : <div className="text-zinc-600 text-sm italic">No upcoming events.</div>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
