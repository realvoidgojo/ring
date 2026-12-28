"use client";

import { useState } from "react";
import { CalendarPlus, Check, CheckSquare, Copy, FileText, Mail, Send } from "lucide-react";
import type { SuggestedAction } from "@/lib/types";

type SuggestedActionsProps = {
  suggestions?: SuggestedAction[];
  disabled?: boolean;
  onSelect: (suggestion: SuggestedAction) => void;
};

function ActionIcon({ action }: { action: string }) {
  if (action === "mail_send") return <Send className="h-3.5 w-3.5" aria-hidden="true" />;
  if (action === "draft_create") return <Mail className="h-3.5 w-3.5" aria-hidden="true" />;
  if (action === "calendar_create") return <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />;
  if (action === "task_create") return <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />;
  if (action === "copy") return <Copy className="h-3.5 w-3.5" aria-hidden="true" />;
  return <FileText className="h-3.5 w-3.5" aria-hidden="true" />;
}

export function SuggestedActions({ suggestions, disabled = false, onSelect }: SuggestedActionsProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!suggestions || suggestions.length === 0) return null;

  const handleCopy = async (item: SuggestedAction) => {
    if (!item.text || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(item.text);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1600);
    } catch {
      /* Clipboard permission unavailable. */
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1" aria-label="Suggested actions">
      {suggestions.map((item) => {
        const isCopy = item.action === "copy";
        const isCopied = isCopy && copiedId === item.id;
        return (
          <button
            key={item.id}
            type="button"
            disabled={disabled && !isCopy}
            onClick={() => (isCopy ? void handleCopy(item) : onSelect(item))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900/80 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-white transition-colors duration-150 disabled:opacity-50"
          >
            {isCopied ? (
              <Check className="h-3.5 w-3.5 text-ringaccent" aria-hidden="true" />
            ) : (
              <ActionIcon action={item.action} />
            )}
            <span>{isCopied ? "Copied" : item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
