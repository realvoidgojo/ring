"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Play, RotateCw, ShieldAlert, Square, X } from "lucide-react";
import {
  approveWorkflowStep,
  cancelWorkflow,
  createWorkflow,
  rejectWorkflowStep,
  resumeWorkflow,
  type WorkflowView,
} from "@/lib/api";

const STATUS_BADGE: Record<string, string> = {
  queued: "border-zinc-700 text-zinc-300",
  running: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  awaiting_approval: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  succeeded: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  failed: "border-red-500/40 bg-red-500/10 text-red-200",
  cancelled: "border-zinc-700 bg-zinc-800/70 text-zinc-400",
  skipped: "border-zinc-800 text-zinc-500",
  expired: "border-zinc-700 text-zinc-400",
  uncertain: "border-amber-500/50 bg-amber-500/15 text-amber-200",
};

const actionLabels: Record<string, string> = {
  mail_list: "Recent emails",
  drive_search: "Drive files",
  calendar_list: "Upcoming events",
};

function formatSummary(summary: Record<string, any> | null | undefined): string {
  if (!summary) return "";
  if (typeof summary.reply === "string" && summary.reply) return summary.reply;
  if (typeof summary.count === "number") return String(summary.count);
  if (typeof summary.name === "string") return summary.name;
  if (typeof summary.subject === "string") return summary.subject;
  return summary.ok ? "Verified" : "";
}

export function WorkflowPanel({
  onClose,
  historyStatus,
  workflows,
  onUpdated,
}: {
  onClose: () => void;
  historyStatus: "loading" | "ready" | "error";
  workflows: WorkflowView[];
  onUpdated: (wf: WorkflowView) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function runQuickBriefWorkflow() {
    setError("");
    setBusyId("new");
    try {
      const wf = await createWorkflow({
        goal: "Check recent mail, Drive files, and upcoming calendar events",
        steps: [
          { id: "mail", action: "mail_list", args: {} },
          { id: "drive", action: "drive_search", args: { query: "" } },
          { id: "calendar", action: "calendar_list", args: {} },
        ],
      });
      onUpdated(wf);
    } catch (err: any) {
      setError(err?.message || "Could not start check");
    } finally {
      setBusyId(null);
    }
  }

  async function handleAction(wfId: string, fn: () => Promise<WorkflowView>) {
    setError("");
    setBusyId(wfId);
    try {
      const next = await fn();
      onUpdated(next);
    } catch (err: any) {
      setError(err?.message || "Could not update check");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="checks-title" onCancel={onClose}
      className="m-auto max-h-[85dvh] w-[min(32rem,92vw)] overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100 backdrop:bg-black/60 [color-scheme:dark]">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="checks-title" className="font-medium">Workspace checks</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-2 hover:bg-zinc-800"><X size={16} /></button>
        </div>
        <p className="text-sm text-zinc-300">See how many recent emails, Drive files and upcoming events Ring finds. This check is read-only.</p>
        <div>
          <button
            type="button"
            disabled={busyId !== null || historyStatus === "loading"}
            onClick={() => void runQuickBriefWorkflow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            {busyId === "new" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
            {busyId === "new" ? "Checking…" : "Run check"}
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {historyStatus === "loading" ? <p role="status">Loading checks…</p> : (
          <>
          {historyStatus === "error" && <p role="alert">Couldn’t load recent checks.</p>}
          {workflows.length === 0 && historyStatus === "ready" ? (
          <p className="text-sm text-zinc-400">No checks to show.</p>
        ) : (
          <div className="divide-y divide-zinc-800">
            {workflows.map((wf) => {
              const active = wf.status === "queued" || wf.status === "running" || wf.status === "awaiting_approval";
              const isBusy = busyId !== null;
              return (
                <details key={wf.id} open={active || wf === workflows[0]} className="space-y-2 py-3 text-sm">
                  <summary className="cursor-pointer text-zinc-200 [overflow-wrap:anywhere]">
                    {wf.goal === "Check recent mail, Drive files, and upcoming calendar events" ? "Workspace check" : wf.goal}
                    {wf.created_at && <time className="ml-2 text-xs text-zinc-400" dateTime={wf.created_at}>{new Date(wf.created_at).toLocaleString()}</time>}
                  </summary>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize ${
                          STATUS_BADGE[wf.status] || "border-zinc-700 text-zinc-300"
                        }`}
                      >
                        {wf.status.replaceAll("_", " ")}
                      </span>

                    </div>

                    <div className="flex items-center gap-1.5">
                      {(wf.status === "queued" || wf.status === "running") && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAction(wf.id, () => resumeWorkflow(wf.id))}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                        >
                          <RotateCw className="h-3 w-3" />
                          Resume
                        </button>
                      )}
                      {active && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAction(wf.id, () => cancelWorkflow(wf.id))}
                          className="inline-flex items-center gap-1 rounded-md border border-red-500/30 px-2 py-1 text-[11px] text-red-200 hover:bg-red-500/15 disabled:opacity-50"
                        >
                          <Square className="h-3 w-3" />
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>

                  {wf.error_summary && (
                    <div className="flex items-center gap-1.5 text-xs text-amber-200">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      <span>{wf.error_summary}</span>
                    </div>
                  )}

                  <div className="space-y-2">
                    {wf.steps.map((s) => (
                      <div key={s.step_id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                          {s.status !== "succeeded" && <span className="capitalize text-amber-200">{s.status.replaceAll("_", " ")}</span>}
                          <span className="text-zinc-300">{actionLabels[s.action] || s.action.replaceAll("_", " ")}</span>
                          {s.result_summary && (
                            <span className="text-zinc-300 tabular-nums [overflow-wrap:anywhere]">{formatSummary(s.result_summary)}</span>
                          )}
                          {s.error_message && <span className="text-red-300 break-words">{s.error_message}</span>}
                        </div>

                        {s.status === "awaiting_approval" && s.approval_id && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleAction(wf.id, () => approveWorkflowStep(wf.id, s.approval_id!))
                              }
                              className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-[11px] font-medium text-black hover:bg-zinc-200 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleAction(wf.id, () => rejectWorkflowStep(wf.id, s.approval_id!))
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                            >
                              <X className="h-3 w-3" />
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              );
            })}
          </div>
          )}
          </>
        )}
      </div>
    </dialog>
  );
}
