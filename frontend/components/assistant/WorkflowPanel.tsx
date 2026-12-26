"use client";

import { useState } from "react";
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

function formatSummary(summary: Record<string, any> | null | undefined): string {
  if (!summary) return "";
  if (typeof summary.reply === "string" && summary.reply) return summary.reply;
  if (typeof summary.count === "number") return `${summary.count} verified item(s)`;
  if (typeof summary.name === "string") return summary.name;
  if (typeof summary.subject === "string") return summary.subject;
  return summary.ok ? "Verified" : "";
}

export function WorkflowPanel({
  workflows,
  onUpdated,
}: {
  workflows: WorkflowView[];
  onUpdated: (wf: WorkflowView) => void;
}) {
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
      setError(err?.message || "Could not start workflow");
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
      setError(err?.message || "Workflow action failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="border-b border-zinc-800/70 bg-zinc-900/50 px-4 md:px-6 py-3 shrink-0">
      <div className="mx-auto max-w-3xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-300">Durable workflows</span>
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => void runQuickBriefWorkflow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            {busyId === "new" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
            Run workspace check
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {workflows.length === 0 ? (
          <p className="text-xs text-zinc-500">No saved workflows yet.</p>
        ) : (
          <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
            {workflows.map((wf) => {
              const active = wf.status === "queued" || wf.status === "running" || wf.status === "awaiting_approval";
              const isBusy = busyId === wf.id;
              return (
                <div key={wf.id} className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize ${
                          STATUS_BADGE[wf.status] || "border-zinc-700 text-zinc-300"
                        }`}
                      >
                        {wf.status.replaceAll("_", " ")}
                      </span>
                      <span className="text-xs font-medium text-zinc-200 truncate">{wf.goal}</span>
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

                  <div className="space-y-1">
                    {wf.steps.map((s) => (
                      <div key={s.step_id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] capitalize ${
                              STATUS_BADGE[s.status] || "border-zinc-700 text-zinc-400"
                            }`}
                          >
                            {s.status.replaceAll("_", " ")}
                          </span>
                          <span className="font-mono text-zinc-300">{s.action}</span>
                          {s.result_summary && (
                            <span className="text-zinc-400 truncate">{formatSummary(s.result_summary)}</span>
                          )}
                          {s.error_message && <span className="text-red-300 truncate">{s.error_message}</span>}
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
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
