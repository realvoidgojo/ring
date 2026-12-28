"use client";

import { AlertCircle, ExternalLink, File, FileText, Loader2, RefreshCw, X } from "lucide-react";
import type { DriveDocument } from "@/lib/types";
import { getDriveFileTypeLabel, isValidDriveUrl } from "./driveSourceUtils";

type SourceChipProps = {
  document: DriveDocument;
  locked: boolean;
  onRefresh: (doc: DriveDocument) => void;
  onRemove: (doc: DriveDocument) => void;
};

export function SourceChip({ document, locked, onRefresh, onRemove }: SourceChipProps) {
  const isIndexing = document.status === "indexing";
  const isPending = document.status === "pending";
  const isFailed = document.status === "failed";
  const isPdf = document.mime_type === "application/pdf";
  const openUrl = isValidDriveUrl(document.web_link) ? document.web_link : null;
  const typeLabel = getDriveFileTypeLabel(document.mime_type);

  const chipStyle = isFailed
    ? "border-red-500/40 bg-red-500/10 text-red-100"
    : "border-zinc-700/80 bg-zinc-800/70 text-zinc-200";

  return (
    <div
      className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors duration-150 ${chipStyle}`}
      title={
        isFailed && document.error
          ? `${document.name} — ${document.error}`
          : `${document.name} (${typeLabel})`
      }
    >
      <span className="shrink-0 text-zinc-400" aria-hidden="true">
        {isIndexing || isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-ringaccent" />
        ) : isFailed ? (
          <AlertCircle className="h-3.5 w-3.5 text-red-400" />
        ) : isPdf ? (
          <File className="h-3.5 w-3.5 text-zinc-300" />
        ) : (
          <FileText className="h-3.5 w-3.5 text-zinc-300" />
        )}
      </span>

      {openUrl ? (
        <a
          href={openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-w-0 items-center gap-1 hover:text-white transition-colors duration-150"
          aria-label={`Open ${document.name} in Google Drive`}
        >
          <span className="max-w-32 sm:max-w-44 truncate font-medium">
            {document.name}
          </span>
          <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" aria-hidden="true" />
        </a>
      ) : (
        <span className="max-w-32 sm:max-w-44 truncate font-medium">
          {document.name}
        </span>
      )}

      {(isPending || isIndexing) && (
        <span className="text-xs text-zinc-400 shrink-0">
          {isPending ? "Queued" : "Indexing"}
        </span>
      )}

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          disabled={locked || isIndexing || isPending}
          onClick={() => onRefresh(document)}
          aria-label={isFailed ? `Retry ${document.name}` : `Refresh ${document.name}`}
          title={isFailed ? "Retry indexing" : "Refresh from Drive"}
          className="flex h-5 w-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-700/70 hover:text-white transition-colors duration-150 disabled:opacity-40"
        >
          <RefreshCw className="h-3 w-3" />
        </button>

        <button
          type="button"
          disabled={locked}
          onClick={() => onRemove(document)}
          aria-label={`Remove ${document.name}`}
          title="Remove source"
          className="flex h-5 w-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-700/70 hover:text-white transition-colors duration-150 disabled:opacity-40"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
