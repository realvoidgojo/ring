"use client";

import { CheckCircle2, ExternalLink } from "lucide-react";
import type { DriveCitation, ExecutionReceipt } from "@/lib/types";
import { SourceCitationsList } from "./SourceCitation";

export function ExecutionReceiptCard({
  receipt,
  citations,
}: {
  receipt: ExecutionReceipt;
  citations?: DriveCitation[];
}) {
  const details = receipt.details || {};
  const detailEntries = Object.entries(details).filter(([, val]) => Boolean(val));

  return (
    <div className="w-full rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-ringaccent" aria-hidden="true" />
          <span className="text-sm font-medium text-white">{receipt.title}</span>
        </div>
        {receipt.link && (
          <a
            href={receipt.link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-white transition-colors duration-150"
          >
            Open
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
      </div>

      {detailEntries.length > 0 ? (
        <div className="grid gap-1 text-xs text-zinc-300">
          {detailEntries.map(([key, value]) => (
            <div key={key} className="flex gap-2 min-w-0">
              <span className="capitalize text-zinc-400 shrink-0">{key}:</span>
              <span className="truncate text-zinc-200">{value}</span>
            </div>
          ))}
        </div>
      ) : receipt.summary ? (
        <p className="text-xs text-zinc-300 break-words">{receipt.summary}</p>
      ) : null}

      {receipt.provider_id && (
        <p className="font-mono text-xs text-zinc-400 break-all">
          ID: {receipt.provider_id}
        </p>
      )}

      {citations && citations.length > 0 && <SourceCitationsList citations={citations} />}
    </div>
  );
}
