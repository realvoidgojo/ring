"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import type { DriveCitation } from "@/lib/types";
import { SourceCitationsList } from "./SourceCitation";

export type EditableProposal = {
  action_id?: string;
  pending?: string;
  target?: string;
  action: string;
  args: Record<string, string>;
  missing_fields?: string[];
  citations?: DriveCitation[];
  error?: string;
  disconnected_integration?: boolean;
};

const ACTION_REVIEW_LABELS: Record<string, { title: string; confirm: string }> = {
  mail_send: { title: "Send email", confirm: "Send email" },
  draft_create: { title: "Save Gmail draft", confirm: "Save draft" },
  draft_update: { title: "Update Gmail draft", confirm: "Save draft" },
  mail_trash: { title: "Move email to trash", confirm: "Move to trash" },
  draft_delete: { title: "Delete Gmail draft", confirm: "Delete draft" },
  calendar_create: { title: "Create calendar event", confirm: "Create event" },
  calendar_update: { title: "Rename calendar event", confirm: "Save change" },
  calendar_delete: { title: "Delete calendar event", confirm: "Delete event" },
  drive_create: { title: "Create Drive file", confirm: "Create file" },
  drive_rename: { title: "Rename Drive file", confirm: "Rename file" },
  drive_trash: { title: "Move file to trash", confirm: "Move to trash" },
  task_create: { title: "Add task", confirm: "Add task" },
  task_update: { title: "Update task", confirm: "Save task" },
  task_complete: { title: "Complete task", confirm: "Mark complete" },
  task_reopen: { title: "Reopen task", confirm: "Reopen task" },
  task_delete: { title: "Delete task", confirm: "Delete task" },
  task_move: { title: "Move task", confirm: "Move task" },
  reminder_create: { title: "Set reminder", confirm: "Set reminder" },
  memory_save: { title: "Save to memory", confirm: "Save note" },
};

const DESTRUCTIVE_ACTIONS = new Set([
  "mail_send",
  "mail_trash",
  "draft_delete",
  "drive_trash",
  "calendar_delete",
  "task_delete",
]);

const EDITABLE_KEYS = new Set([
  "to",
  "subject",
  "body",
  "name",
  "start",
  "end",
  "title",
  "description",
  "due_date",
  "priority",
  "status",
  "list_name",
  "remind_at",
  "text",
]);
const MULTILINE_KEYS = new Set(["body", "text", "description"]);

const OPTIONAL_KEYS_BY_ACTION: Record<string, Set<string>> = {
  task_create: new Set(["description", "due_date", "priority", "list_name"]),
  task_update: new Set(["title", "description", "due_date", "priority", "status"]),
};

const FIELD_LABELS: Record<string, string> = {
  to: "To",
  subject: "Subject",
  body: "Body",
  name: "Title",
  start: "Start",
  end: "End",
  title: "Title",
  description: "Notes",
  due_date: "Due date",
  priority: "Priority",
  status: "Status",
  list_name: "List",
  remind_at: "Remind at",
  text: "Note",
};

const EMAIL_PATTERN = /^[^\s,;<>@"']+@[^\s,;<>@"']+\.[^\s,;<>@"']+$/;

export function ActionReviewCard({
  proposal,
  busy,
  onConfirm,
  onCancel,
}: {
  proposal: EditableProposal;
  busy: boolean;
  onConfirm: (editedArgs: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [draftArgs, setDraftArgs] = useState<Record<string, string>>(proposal.args || {});

  useEffect(() => {
    setDraftArgs(proposal.args || {});
  }, [proposal.action_id, proposal.pending, proposal.action, proposal.args]);

  const labels = ACTION_REVIEW_LABELS[proposal.action] || {
    title: proposal.action.replaceAll("_", " "),
    confirm: "Confirm",
  };

  const entries = Object.entries(draftArgs);
  const optionalKeys = OPTIONAL_KEYS_BY_ACTION[proposal.action];
  const toValue = (draftArgs.to ?? "").trim();
  const hasToField = Object.prototype.hasOwnProperty.call(draftArgs, "to");
  const invalidTo = hasToField && (!toValue || !EMAIL_PATTERN.test(toValue));
  const missingRequired = entries.some(
    ([k, v]) => EDITABLE_KEYS.has(k) && !optionalKeys?.has(k) && !String(v || "").trim()
  );

  return (
    <div className="w-full rounded-xl border border-zinc-700 bg-zinc-900/90 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">{labels.title}</h2>
      </div>

      <div className="grid gap-2.5 text-sm">
        {entries.map(([key, value]) => {
          const isTargetId = key === "id" && proposal.target;
          const isEditable = EDITABLE_KEYS.has(key) && !isTargetId;
          const label = isTargetId ? "Selected item" : FIELD_LABELS[key] || key;
          const inputId = `action-field-${key}`;

          if (!isEditable) {
            return (
              <div key={key} className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 break-words whitespace-pre-wrap">
                <span className="block text-xs text-zinc-400">{label}</span>
                <span className="text-zinc-100">{isTargetId ? proposal.target : value}</span>
              </div>
            );
          }

          const isMultiline = MULTILINE_KEYS.has(key);
          const isOptional = optionalKeys?.has(key) ?? false;
          const isInvalid = (key === "to" && invalidTo) || (!isOptional && !String(value || "").trim());

          return (
            <div key={key} className="space-y-1">
              <label htmlFor={inputId} className="block text-xs font-medium text-zinc-400">
                {label}
              </label>
              {isMultiline ? (
                <textarea
                  id={inputId}
                  rows={5}
                  disabled={busy}
                  value={value}
                  onChange={(e) => setDraftArgs((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="ring-scroll w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none disabled:opacity-60"
                />
              ) : (
                <input
                  id={inputId}
                  type={key === "to" ? "email" : "text"}
                  disabled={busy}
                  value={value}
                  placeholder={key === "to" ? "recipient@example.com" : undefined}
                  onChange={(e) => setDraftArgs((prev) => ({ ...prev, [key]: e.target.value }))}
                  className={`w-full rounded-lg border bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60 ${
                    isInvalid ? "border-amber-500/50 focus:border-amber-400" : "border-zinc-700/80 focus:border-ringaccent"
                  }`}
                />
              )}
              {key === "to" && invalidTo && (
                <p className="text-xs text-amber-300">Enter a valid recipient email address.</p>
              )}
            </div>
          );
        })}
      </div>

      {proposal.citations && proposal.citations.length > 0 && (
        <SourceCitationsList citations={proposal.citations} />
      )}

      {proposal.error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {proposal.error}
          </span>
          {proposal.disconnected_integration && (
            <Link
              href="/dashboard/apps"
              className="font-medium text-white underline underline-offset-2 hover:opacity-80"
            >
              Open Apps
            </Link>
          )}
        </div>
      )}

      {DESTRUCTIVE_ACTIONS.has(proposal.action) && !proposal.error && (
        <p className="text-xs text-zinc-400">
          Review the details before confirming.
        </p>
      )}

      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          disabled={busy || invalidTo || missingRequired}
          onClick={() => onConfirm(draftArgs)}
          className="rounded-lg bg-ringaccent px-4 py-2 text-xs font-semibold text-black hover:opacity-90 transition-opacity duration-150 disabled:opacity-40"
        >
          {busy ? "Working…" : proposal.error ? "Retry" : labels.confirm}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors duration-150 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
