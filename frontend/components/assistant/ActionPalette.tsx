"use client";

import Link from "next/link";
import { CalendarPlus, CheckSquare, Clock, FileText, Mail, Send, StickyNote } from "lucide-react";
import type { CapabilityAction } from "@/lib/types";

type ActionPaletteProps = {
  actions: CapabilityAction[];
  hasSources: boolean;
  filterText: string;
  onSelect: (prompt: string) => void;
  onClose: () => void;
};

function PaletteIcon({ action }: { action: string }) {
  if (action === "mail_send") return <Send className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
  if (action === "draft_create") return <Mail className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
  if (action === "calendar_create") return <CalendarPlus className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
  if (action === "task_create") return <CheckSquare className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
  if (action === "reminder_create") return <Clock className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
  if (action === "summarize_sources") return <FileText className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
  return <StickyNote className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />;
}

export function ActionPalette({
  actions,
  hasSources,
  filterText,
  onSelect,
  onClose,
}: ActionPaletteProps) {
  const query = filterText.replace(/^\//, "").trim().toLowerCase();

  const items: CapabilityAction[] = hasSources
    ? [
        {
          action: "summarize_sources",
          label: "Summarize sources",
          category: "drive",
          prompt: "Summarize these documents",
          available: true,
        },
        ...actions,
      ]
    : actions;

  const filtered = items.filter(
    (item) =>
      !query ||
      item.label.toLowerCase().includes(query) ||
      item.action.toLowerCase().includes(query)
  );

  return (
    <div
      role="listbox"
      aria-label="Available actions"
      className="mb-2 rounded-xl border border-zinc-800 bg-zinc-950 p-1.5 space-y-0.5"
    >
      {filtered.length === 0 ? (
        <div className="px-3 py-2 text-xs text-zinc-400">No matching actions.</div>
      ) : (
        filtered.map((item) =>
          item.available ? (
            <button
              key={item.action}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => {
                onSelect(item.prompt);
                onClose();
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-zinc-200 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              <span className="inline-flex items-center gap-2">
                <PaletteIcon action={item.action} />
                <span className="font-medium">{item.label}</span>
              </span>
              <span className="text-zinc-500 truncate">{item.prompt.trim()}…</span>
            </button>
          ) : (
            <div
              key={item.action}
              className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs text-zinc-500"
            >
              <span className="inline-flex items-center gap-2">
                <PaletteIcon action={item.action} />
                <span>{item.label}</span>
              </span>
              <Link
                href="/dashboard/apps"
                className="text-zinc-400 underline underline-offset-2 hover:text-white"
              >
                Connect in Apps
              </Link>
            </div>
          )
        )
      )}
    </div>
  );
}
