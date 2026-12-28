"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { DriveDocument } from "@/lib/types";
import { SourceChip } from "./SourceChip";

const COLLAPSED_CHIP_COUNT = 4;

type ChatSourcesProps = {
  documents: DriveDocument[];
  enabled: boolean;
  locked: boolean;
  syncError: string;
  sendBlockedReason: string | null;
  onToggleEnabled: () => void;
  onRefresh: (doc: DriveDocument) => void;
  onRemove: (doc: DriveDocument) => void;
  onRetrySync: () => void;
};

export function ChatSources({
  documents,
  enabled,
  locked,
  syncError,
  sendBlockedReason,
  onToggleEnabled,
  onRefresh,
  onRemove,
  onRetrySync,
}: ChatSourcesProps) {
  const [expanded, setExpanded] = useState(false);

  if (documents.length === 0) return null;

  const hasOverflow = documents.length > COLLAPSED_CHIP_COUNT;
  const visibleDocs =
    hasOverflow && !expanded ? documents.slice(0, COLLAPSED_CHIP_COUNT) : documents;
  const hiddenCount = documents.length - visibleDocs.length;
  const failedDocs = documents.filter((d) => d.status === "failed");

  return (
    <div className="border-b border-zinc-800/80 px-1 pb-2.5 mb-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-zinc-300">
            Sources ({documents.length})
          </span>
          {hasOverflow && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition-colors duration-150"
            >
              {expanded ? (
                <>
                  Show less <ChevronUp className="h-3 w-3" />
                </>
              ) : (
                <>
                  +{hiddenCount} more <ChevronDown className="h-3 w-3" />
                </>
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-400">Use sources</span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Use sources"
            disabled={locked}
            onClick={onToggleEnabled}
            className={`relative h-5 w-9 rounded-full transition-colors duration-150 disabled:opacity-50 ${
              enabled ? "bg-ringaccent" : "bg-zinc-700"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform duration-150 ${
                enabled ? "left-4" : "left-0.5"
              }`}
            />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {visibleDocs.map((doc) => (
          <SourceChip
            key={doc.file_id}
            document={doc}
            locked={locked}
            onRefresh={onRefresh}
            onRemove={onRemove}
          />
        ))}
      </div>

      {syncError && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
          <span>{syncError}</span>
          <button
            type="button"
            onClick={onRetrySync}
            className="shrink-0 font-medium underline underline-offset-2 hover:text-white"
          >
            Retry
          </button>
        </div>
      )}

      {enabled && failedDocs.length > 0 && (
        <div className="space-y-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs text-red-200">
          {failedDocs.map((doc) => (
            <div key={doc.file_id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="font-medium">{doc.name}:</span>{" "}
                {doc.error || "Could not index this file."}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onRefresh(doc)}
                  className="font-medium underline underline-offset-2 hover:text-white disabled:opacity-50"
                >
                  Retry
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onRemove(doc)}
                  className="font-medium underline underline-offset-2 hover:text-white disabled:opacity-50"
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {enabled && failedDocs.length === 0 && sendBlockedReason && (
        <p className="text-xs text-zinc-400">{sendBlockedReason}</p>
      )}
    </div>
  );
}
