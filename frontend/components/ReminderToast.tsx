"use client";

import { useEffect, useState } from "react";

import { getRealUserId, MOCK_USER_ID } from "@/lib/user";

type ReminderEvent = {
  type: "reminder";
  reminder_id: string;
  title: string;
  remind_at: string;
};

export function ReminderToast() {
  const [event, setEvent] = useState<ReminderEvent | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    
    if (typeof window !== "undefined" && "Notification" in window) {
      Notification.requestPermission();
    }

    async function init() {
      const userId = await getRealUserId();
      if (!userId || userId === MOCK_USER_ID) return;
      
      const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/$/, "");
      const wsUrl = base.replace(/^http/, "ws") + `/api/ws/notifications/${userId}`;
      
      ws = new WebSocket(wsUrl);
      ws.onmessage = (message) => {
        const data = JSON.parse(message.data) as ReminderEvent;
        if (data.type === "reminder") {
          setEvent(data);
          
          // Show native notification
          if (Notification.permission === "granted") {
            new Notification("Ring Reminder", {
              body: data.title,
              icon: "/favicon.ico"
            });
          }
        }
      };
    }
    
    init();
    return () => {
      if (ws) ws.close();
    };
  }, []);

  if (!event) return null;
  return (
    <div className="fixed right-6 top-6 rounded-lg border border-ringaccent bg-ringcard p-4 shadow-xl">
      <p className="text-sm font-semibold">Reminder</p>
      <p className="text-sm">{event.title}</p>
    </div>
  );
}

