"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  conversationSources,
  getDriveSource,
  refreshDriveSource,
  registerDriveSource,
} from "@/lib/api";
import type { ChatSources, DriveDocument, DriveSearchFile, SourceSelection } from "@/lib/types";
import { formatSourceError, MAX_CHAT_SOURCES } from "./driveSourceUtils";

const MAX_CONCURRENT_INDEX = 2;
const POLL_INTERVAL_MS = 2500;
const MAX_POLL_ATTEMPTS = 40;
const RETRY_429_DELAYS_MS = [2500, 5000, 7500];

type UseChatSourcesOptions = {
  demo: boolean;
  initialConversationId?: string;
  conversationId?: string;
  initialSources?: ChatSources;
  locked: boolean;
};

function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function useChatSources({
  demo,
  initialConversationId,
  conversationId,
  initialSources,
  locked,
}: UseChatSourcesOptions) {
  const initialDocs = useMemo(() => initialSources?.documents ?? [], [initialSources]);
  const initialEnabled = Boolean(initialSources?.enabled && initialDocs.length > 0);

  const [documents, setDocuments] = useState<DriveDocument[]>(initialDocs);
  const [enabled, setEnabled] = useState<boolean>(initialEnabled);
  const [syncError, setSyncError] = useState<string>("");
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const generationRef = useRef(0);
  const documentsRef = useRef<DriveDocument[]>(initialDocs);
  const enabledRef = useRef<boolean>(initialEnabled);
  const conversationIdRef = useRef<string | undefined>(conversationId);
  const activeControllersRef = useRef<Set<AbortController>>(new Set());
  const activeFileOpsRef = useRef<Set<string>>(new Set());
  const queueRef = useRef<Array<() => Promise<void>>>([]);
  const inFlightCountRef = useRef(0);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pollAttemptsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);

  const abortAllRequests = useCallback(() => {
    for (const ctrl of activeControllersRef.current) {
      ctrl.abort();
    }
    activeControllersRef.current.clear();
    activeFileOpsRef.current.clear();
    queueRef.current = [];
    inFlightCountRef.current = 0;
  }, []);

  // Reset only when switching to another conversation or opening a new chat route.
  useEffect(() => {
    generationRef.current += 1;
    abortAllRequests();
    pollAttemptsRef.current.clear();
    const docs = initialSources?.documents ?? [];
    const nextEnabled = Boolean(initialSources?.enabled && docs.length > 0);
    setDocuments(docs);
    documentsRef.current = docs;
    setEnabled(nextEnabled);
    enabledRef.current = nextEnabled;
    setSyncError("");
    setIsSyncing(false);
  }, [initialConversationId, initialSources, abortAllRequests]);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      abortAllRequests();
    };
  }, [abortAllRequests]);

  const persistSelection = useCallback((nextDocs: DriveDocument[], nextEnabled: boolean) => {
    const cid = conversationIdRef.current;
    if (demo || !cid) return;
    const gen = generationRef.current;
    const documentIds = nextDocs
      .filter((d) => !d.id.startsWith("pending:"))
      .map((d) => d.id);
    const effectiveEnabled = documentIds.length > 0 ? nextEnabled : false;

    const run = async () => {
      if (gen !== generationRef.current || conversationIdRef.current !== cid) return;
      const ctrl = new AbortController();
      activeControllersRef.current.add(ctrl);
      setIsSyncing(true);
      try {
        await conversationSources(
          cid,
          { document_ids: documentIds, enabled: effectiveEnabled },
          ctrl.signal
        );
        if (gen === generationRef.current) {
          setSyncError("");
        }
      } catch (err: any) {
        if (err?.name === "AbortError" || gen !== generationRef.current) return;
        setSyncError("Could not save source changes. Retry saving.");
      } finally {
        activeControllersRef.current.delete(ctrl);
        if (gen === generationRef.current) {
          setIsSyncing(false);
        }
      }
    };

    persistQueueRef.current = persistQueueRef.current.then(run, run);
  }, [demo]);

  const pumpQueue = useCallback(() => {
    while (inFlightCountRef.current < MAX_CONCURRENT_INDEX && queueRef.current.length > 0) {
      const next = queueRef.current.shift();
      if (!next) continue;
      inFlightCountRef.current += 1;
      void next().finally(() => {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        pumpQueue();
      });
    }
  }, []);

  const enqueueIndexTask = useCallback(
    (task: () => Promise<void>) => {
      queueRef.current.push(task);
      pumpQueue();
    },
    [pumpQueue]
  );

  const runIndexRequest = useCallback(
    (
      fileId: string,
      requestFn: (signal: AbortSignal) => Promise<DriveDocument>,
      attemptIndex = 0
    ) => {
      const gen = generationRef.current;
      enqueueIndexTask(async () => {
        if (gen !== generationRef.current) return;
        if (!documentsRef.current.some((d) => d.file_id === fileId)) return;

        const ctrl = new AbortController();
        activeControllersRef.current.add(ctrl);
        activeFileOpsRef.current.add(fileId);

        setDocuments((prev) =>
          prev.map((d) => (d.file_id === fileId ? { ...d, status: "indexing", error: null } : d))
        );

        try {
          const saved = await requestFn(ctrl.signal);
          activeControllersRef.current.delete(ctrl);
          activeFileOpsRef.current.delete(fileId);

          if (gen !== generationRef.current) return;
          if (!documentsRef.current.some((d) => d.file_id === fileId)) return;

          pollAttemptsRef.current.delete(saved.id);
          const nextDocs = documentsRef.current.map((d) =>
            d.file_id === fileId ? saved : d
          );
          documentsRef.current = nextDocs;
          setDocuments(nextDocs);

          if (conversationIdRef.current) {
            persistSelection(nextDocs, enabledRef.current);
          }
        } catch (err: any) {
          activeControllersRef.current.delete(ctrl);
          activeFileOpsRef.current.delete(fileId);

          if (err?.name === "AbortError" || gen !== generationRef.current) return;
          if (!documentsRef.current.some((d) => d.file_id === fileId)) return;

          if (
            err instanceof ApiError &&
            err.status === 429 &&
            attemptIndex < RETRY_429_DELAYS_MS.length
          ) {
            const waitCtrl = new AbortController();
            activeControllersRef.current.add(waitCtrl);
            const continued = await sleepAbortable(
              RETRY_429_DELAYS_MS[attemptIndex],
              waitCtrl.signal
            );
            activeControllersRef.current.delete(waitCtrl);
            if (continued && gen === generationRef.current) {
              runIndexRequest(fileId, requestFn, attemptIndex + 1);
            }
            return;
          }

          const message = formatSourceError(err, "Could not index this file. Retry or remove it.");
          setDocuments((prev) =>
            prev.map((d) =>
              d.file_id === fileId ? { ...d, status: "failed", error: message } : d
            )
          );
        }
      });
    },
    [enqueueIndexTask, persistSelection]
  );

  // Bounded polling only when a registered document is still pending/indexing.
  useEffect(() => {
    if (demo) return;
    const pollTargets = documents.filter(
      (d) =>
        !d.id.startsWith("pending:") &&
        (d.status === "pending" || d.status === "indexing") &&
        !activeFileOpsRef.current.has(d.file_id)
    );
    if (pollTargets.length === 0) return;

    const gen = generationRef.current;
    const timer = window.setTimeout(async () => {
      if (gen !== generationRef.current) return;
      for (const doc of pollTargets) {
        if (gen !== generationRef.current) return;
        const attempts = pollAttemptsRef.current.get(doc.id) ?? 0;
        if (attempts >= MAX_POLL_ATTEMPTS) {
          setDocuments((prev) =>
            prev.map((d) =>
              d.id === doc.id
                ? { ...d, status: "failed", error: "Indexing took too long. Retry or remove it." }
                : d
            )
          );
          continue;
        }
        pollAttemptsRef.current.set(doc.id, attempts + 1);
        const ctrl = new AbortController();
        activeControllersRef.current.add(ctrl);
        try {
          const latest = await getDriveSource(doc.id, ctrl.signal);
          if (gen !== generationRef.current) return;
          if (!documentsRef.current.some((d) => d.id === doc.id)) continue;
          if (latest.status === "ready" || latest.status === "failed") {
            pollAttemptsRef.current.delete(doc.id);
          }
          setDocuments((prev) => prev.map((d) => (d.id === doc.id ? latest : d)));
        } catch (err: any) {
          if (err?.name === "AbortError" || gen !== generationRef.current) return;
          if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
            setDocuments((prev) =>
              prev.map((d) =>
                d.id === doc.id
                  ? {
                      ...d,
                      status: "failed",
                      error: formatSourceError(err, "Source unavailable. Refresh or remove it."),
                    }
                  : d
              )
            );
          }
        } finally {
          activeControllersRef.current.delete(ctrl);
        }
      }
    }, POLL_INTERVAL_MS);

    return () => window.clearTimeout(timer);
  }, [demo, documents]);

  const addFiles = useCallback(
    (files: DriveSearchFile[]) => {
      if (demo || locked || files.length === 0) return;
      const existingFileIds = new Set(documentsRef.current.map((d) => d.file_id));
      const availableSlots = Math.max(0, MAX_CHAT_SOURCES - documentsRef.current.length);
      const additions = files
        .filter((f) => !existingFileIds.has(f.id))
        .slice(0, availableSlots);

      if (additions.length === 0) return;

      const hadNoDocs = documentsRef.current.length === 0;
      const placeholders: DriveDocument[] = additions.map((f) => ({
        id: `pending:${f.id}`,
        file_id: f.id,
        name: f.name,
        mime_type: f.mimeType,
        label: f.label,
        web_link: null,
        modified_time: new Date().toISOString(),
        status: "pending",
        error: null,
        indexed_at: null,
      }));

      const nextDocs = [...documentsRef.current, ...placeholders];
      const nextEnabled = hadNoDocs ? true : enabledRef.current;

      documentsRef.current = nextDocs;
      enabledRef.current = nextEnabled;
      setDocuments(nextDocs);
      setEnabled(nextEnabled);

      for (const file of additions) {
        runIndexRequest(file.id, (signal) => registerDriveSource(file.id, signal));
      }
    },
    [demo, locked, runIndexRequest]
  );

  const removeDocument = useCallback(
    (doc: DriveDocument) => {
      if (demo || locked) return;
      pollAttemptsRef.current.delete(doc.id);
      const nextDocs = documentsRef.current.filter((d) => d.file_id !== doc.file_id);
      const nextEnabled = nextDocs.length === 0 ? false : enabledRef.current;
      documentsRef.current = nextDocs;
      enabledRef.current = nextEnabled;
      setDocuments(nextDocs);
      setEnabled(nextEnabled);

      if (conversationIdRef.current) {
        persistSelection(nextDocs, nextEnabled);
      }
    },
    [demo, locked, persistSelection]
  );

  const refreshDocument = useCallback(
    (doc: DriveDocument) => {
      if (demo || locked) return;
      if (activeFileOpsRef.current.has(doc.file_id)) return;
      pollAttemptsRef.current.delete(doc.id);

      if (doc.id.startsWith("pending:")) {
        runIndexRequest(doc.file_id, (signal) => registerDriveSource(doc.file_id, signal));
      } else {
        runIndexRequest(doc.file_id, (signal) => refreshDriveSource(doc.id, signal));
      }
    },
    [demo, locked, runIndexRequest]
  );

  const toggleEnabled = useCallback(
    (next?: boolean) => {
      if (demo || locked || documentsRef.current.length === 0) return;
      const nextEnabled = typeof next === "boolean" ? next : !enabledRef.current;
      enabledRef.current = nextEnabled;
      setEnabled(nextEnabled);

      if (conversationIdRef.current) {
        persistSelection(documentsRef.current, nextEnabled);
      }
    },
    [demo, locked, persistSelection]
  );

  const retrySync = useCallback(() => {
    if (demo || !conversationIdRef.current) return;
    persistSelection(documentsRef.current, enabledRef.current);
  }, [demo, persistSelection]);

  const refreshFromServer = useCallback(async () => {
    const cid = conversationIdRef.current;
    if (demo || !cid) return;
    const gen = generationRef.current;
    const ctrl = new AbortController();
    activeControllersRef.current.add(ctrl);
    try {
      const latest = await conversationSources(cid, undefined, ctrl.signal);
      if (gen !== generationRef.current || conversationIdRef.current !== cid) return;
      documentsRef.current = latest.documents;
      enabledRef.current = latest.enabled && latest.documents.length > 0;
      setDocuments(latest.documents);
      setEnabled(enabledRef.current);
      setSyncError("");
    } catch {
      /* Keep local state if refresh fails. */
    } finally {
      activeControllersRef.current.delete(ctrl);
    }
  }, [demo]);

  const getSelection = useCallback((): SourceSelection => {
    return {
      document_ids: documentsRef.current
        .filter((d) => !d.id.startsWith("pending:"))
        .map((d) => d.id),
      enabled: enabledRef.current,
    };
  }, []);

  const failedDocuments = useMemo(
    () => documents.filter((d) => d.status === "failed"),
    [documents]
  );
  const pendingDocuments = useMemo(
    () => documents.filter((d) => d.status === "pending" || d.status === "indexing"),
    [documents]
  );

  const sendBlockedReason = useMemo(() => {
    if (demo || !enabled || documents.length === 0) return null;
    if (failedDocuments.length > 0) {
      if (failedDocuments.length === 1) {
        return `"${failedDocuments[0].name}" isn’t ready. Retry, remove it, or turn off sources.`;
      }
      return `${failedDocuments.length} sources failed. Retry, remove them, or turn off sources.`;
    }
    if (pendingDocuments.length > 0) {
      return "Waiting for sources to finish indexing.";
    }
    return null;
  }, [demo, documents.length, enabled, failedDocuments, pendingDocuments.length]);

  return {
    documents,
    enabled,
    syncError,
    isSyncing,
    failedDocuments,
    pendingDocuments,
    sendBlockedReason,
    addFiles,
    removeDocument,
    refreshDocument,
    toggleEnabled,
    retrySync,
    refreshFromServer,
    getSelection,
  };
}
