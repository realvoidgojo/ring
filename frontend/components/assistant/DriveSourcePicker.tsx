"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, File, FileText, Presentation, Loader2, Search, Table, X } from "lucide-react";
import { searchDriveSources } from "@/lib/api";
import type { DriveDocument, DriveSearchFile } from "@/lib/types";
import {
  formatSourceError,
  isDriveDisconnectedError,
  MAX_CHAT_SOURCES,
} from "./driveSourceUtils";

type DriveSourcePickerProps = {
  isOpen: boolean;
  attachedDocuments: DriveDocument[];
  onClose: () => void;
  onAdd: (files: DriveSearchFile[]) => void;
};

export function DriveSourcePicker({
  isOpen,
  attachedDocuments,
  onClose,
  onAdd,
}: DriveSourcePickerProps) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<DriveSearchFile[]>([]);
  const [selected, setSelected] = useState<Map<string, DriveSearchFile>>(new Map());
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [error, setError] = useState("");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const attachedIds = useMemo(
    () => new Set(attachedDocuments.map((d) => d.file_id)),
    [attachedDocuments]
  );

  const remainingSlots = Math.max(0, MAX_CHAT_SOURCES - attachedDocuments.length);

  const runSearch = useCallback(async (searchText: string, pageToken?: string) => {
    activeAbortRef.current?.abort();
    const ctrl = new AbortController();
    activeAbortRef.current = ctrl;
    const reqId = ++requestIdRef.current;

    if (!pageToken) {
      setNextPage(null);
      setFiles([]);
    }
    setLoading(true);
    setError("");
    setDisconnected(false);

    try {
      const data = await searchDriveSources(searchText.trim(), ctrl.signal, pageToken);
      if (ctrl.signal.aborted || reqId !== requestIdRef.current) return;
      const incoming = data.files.filter(file => file.label && file.group);
      setNextPage(data.nextPageToken ?? null);
      setFiles(previous => Array.from(new Map(
        [...(pageToken ? previous : []), ...incoming].map(file => [file.id, file])
      ).values()));
    } catch (err: any) {
      if (err?.name === "AbortError" || ctrl.signal.aborted || reqId !== requestIdRef.current) {
        return;
      }
      if (isDriveDisconnectedError(err)) {
        setDisconnected(true);
        setFiles([]);
      } else {
        setError(formatSourceError(err, "Could not search Google Drive. Try again."));
        setFiles([]);
      }
    } finally {
      if (!ctrl.signal.aborted && reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      activeAbortRef.current?.abort();
      return;
    }
    setQuery("");
    setSelected(new Map());
    setError("");
    setDisconnected(false);
    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(focusTimer);
      activeAbortRef.current?.abort();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      void runSearch(query);
    }, query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [isOpen, query, runSearch]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleFile = (file: DriveSearchFile) => {
    if (attachedIds.has(file.id)) return;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(file.id)) {
        next.delete(file.id);
      } else if (next.size < remainingSlots) {
        next.set(file.id, file);
      }
      return next;
    });
  };

  const handleConfirm = () => {
    if (selected.size === 0) return;
    onAdd(Array.from(selected.values()));
    onClose();
  };

  const renderIcon = ({ group, mimeType }: DriveSearchFile) => {
    if (group === "slide") return <Presentation className="h-4 w-4 text-zinc-300" />;
    if (group === "sheet") return <Table className="h-4 w-4 text-zinc-300" />;
    if (mimeType === "application/pdf") {
      return <File className="h-4 w-4 text-zinc-300" />;
    }
    return <FileText className="h-4 w-4 text-zinc-300" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-picker-title"
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <h2 id="drive-picker-title" className="text-base font-semibold text-white">
            Add Google Drive sources
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {disconnected ? (
          <div className="flex flex-col items-center justify-center gap-4 px-6 py-10 text-center">
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-white">Google Drive isn’t connected</p>
              <p className="text-xs text-zinc-400">
                Connect Google and enable Drive in Apps to select files for this chat.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
              >
                Cancel
              </button>
              <Link
                href="/dashboard/apps"
                onClick={onClose}
                className="rounded-xl bg-ringaccent px-4 py-2 text-xs font-semibold text-black hover:opacity-90 transition-opacity duration-150"
              >
                Open Apps
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="border-b border-zinc-800/80 px-5 py-3 space-y-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={(e) => {
                    activeAbortRef.current?.abort();
                    setNextPage(null);
                    setFiles([]);
                    setLoading(true);
                    setQuery(e.target.value);
                  }}
                  aria-label="Search Google Drive"
                  placeholder="Search Google Drive"
                  className="w-full rounded-xl border border-zinc-700/80 bg-zinc-900 py-2 pl-9 pr-3 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
                />
              </div>
              <p className="text-xs text-zinc-400">
                Documents, presentations, spreadsheets and text files.
              </p>
            </div>

            <div className="ring-scroll flex-1 min-h-56 max-h-80 overflow-y-auto px-2 py-2">
              {loading && !files.length ? (
                <div className="flex h-44 items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-ringaccent" />
                  Searching Drive…
                </div>
              ) : error ? (
                <div className="flex h-44 flex-col items-center justify-center gap-3 px-4 text-center">
                  <p className="text-xs text-amber-200">{error}</p>
                  <button
                    type="button"
                    onClick={() => void runSearch(query)}
                    className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors duration-150"
                  >
                    Retry search
                  </button>
                </div>
              ) : files.length === 0 ? (
                <div className="flex h-44 items-center justify-center px-4 text-center text-xs text-zinc-400">
                  {query.trim()
                    ? `No supported files matched "${query.trim()}".`
                    : "No supported files found in Google Drive."}
                </div>
              ) : (
                <ul className="space-y-1">
                  {files.map((file) => {
                    const alreadyAdded = attachedIds.has(file.id);
                    const isChecked = selected.has(file.id);
                    const limitReached = !isChecked && selected.size >= remainingSlots;
                    const disabled = alreadyAdded || limitReached;
                    const typeLabel = file.label;

                    return (
                      <li key={file.id}>
                        <label
                          className={`flex items-center gap-3 rounded-xl focus-within:ring-1 focus-within:ring-ringaccent px-3 py-2.5 text-sm transition-colors duration-150 ${
                            disabled
                              ? "cursor-not-allowed opacity-55"
                              : "cursor-pointer hover:bg-zinc-900"
                          } ${isChecked ? "bg-zinc-900" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked || alreadyAdded}
                            disabled={disabled}
                            onChange={() => toggleFile(file)}
                            className="sr-only"
                          />
                          <span
                            aria-hidden="true"
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150 ${
                              isChecked
                                ? "border-ringaccent bg-ringaccent text-black"
                                : alreadyAdded
                                  ? "border-zinc-600 bg-zinc-800 text-zinc-400"
                                  : "border-zinc-600 bg-zinc-950"
                            }`}
                          >
                            {(isChecked || alreadyAdded) && <Check className="h-3 w-3 stroke-[3]" />}
                          </span>

                          <span className="shrink-0" aria-hidden="true">
                            {renderIcon(file)}
                          </span>

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-zinc-100">
                              {file.name}
                            </p>
                            <p className="text-xs text-zinc-400">
                              {alreadyAdded
                                ? `${typeLabel} · Added`
                                : typeLabel}
                            </p>
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
              {nextPage && !error && (
                <button type="button" disabled={loading} onClick={() => void runSearch(query, nextPage)}
                  className="block w-full rounded-lg py-3 text-xs font-medium text-ringaccent hover:bg-zinc-900">
                  {loading ? "Loading…" : "Show more files"}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 px-5 py-3.5">
              <span className="text-xs text-zinc-400">
                {remainingSlots === 0
                  ? "20 source limit reached."
                  : `${selected.size} selected (${attachedDocuments.length + selected.size}/${MAX_CHAT_SOURCES})`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selected.size === 0}
                  onClick={handleConfirm}
                  className="rounded-xl bg-ringaccent px-4 py-2 text-xs font-semibold text-black hover:opacity-90 transition-opacity duration-150 disabled:opacity-40"
                >
                  Add to chat
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
