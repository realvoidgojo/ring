"use client";

import { ExternalLink } from "lucide-react";
import type { DriveCitation } from "@/lib/types";
import { isValidDriveUrl } from "./driveSourceUtils";

function formatCitationLocation(citation: DriveCitation): string {
  const parts: string[] = [];
  if (citation.heading) parts.push(citation.heading);
  if (citation.page !== null && citation.page !== undefined) {
    parts.push(`p. ${citation.page}`);
  }
  return parts.join(" · ");
}

export function SourceCitation({ citation }: { citation: DriveCitation }) {
  if (!isValidDriveUrl(citation.url)) {
    return <span>[{citation.id}]</span>;
  }

  const location = formatCitationLocation(citation);
  const titleText = location ? `${citation.name} (${location})` : citation.name;
  const ariaLabel = location
    ? `Open ${citation.name}, ${location}, in Google Drive`
    : `Open ${citation.name} in Google Drive`;

  return (
    <span className="group relative inline-flex items-baseline align-baseline">
      <a
        href={citation.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={ariaLabel}
        title={titleText}
        className="mx-0.5 inline-flex items-center rounded border border-zinc-700/80 bg-zinc-800/90 px-1 py-0 text-xs font-medium leading-4 text-ringaccent hover:border-ringaccent hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ringaccent transition-colors duration-150"
      >
        [{citation.id}]
      </a>
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full left-1/2 z-20 mb-1.5 w-max max-w-60 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-left text-xs text-zinc-200 opacity-0 transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
      >
        <span className="block truncate font-medium text-white">{citation.name}</span>
        {location && <span className="block truncate text-xs text-zinc-400">{location}</span>}
      </span>
    </span>
  );
}

export function SourceCitationsList({ citations }: { citations?: DriveCitation[] }) {
  if (!citations || citations.length === 0) return null;

  const unique: DriveCitation[] = [];
  const seen = new Set<number>();
  for (const c of citations) {
    if (seen.has(c.id) || !isValidDriveUrl(c.url)) continue;
    seen.add(c.id);
    unique.push(c);
  }

  if (unique.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1" aria-label="Cited sources">
      {unique.map((citation) => {
        const location = formatCitationLocation(citation);
        const ariaLabel = location
          ? `Open ${citation.name}, ${location}, in Google Drive`
          : `Open ${citation.name} in Google Drive`;

        return (
          <a
            key={citation.id}
            href={citation.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={ariaLabel}
            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2 py-1 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ringaccent transition-colors duration-150"
          >
            <span className="font-medium text-ringaccent shrink-0">[{citation.id}]</span>
            <span className="max-w-44 sm:max-w-60 truncate">{citation.name}</span>
            {location && (
              <span className="text-zinc-400 shrink-0">· {location}</span>
            )}
            <ExternalLink className="h-3 w-3 text-zinc-400 shrink-0" aria-hidden="true" />
          </a>
        );
      })}
    </div>
  );
}
