import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Brain, Calendar as CalendarIcon, CheckCircle2, Circle, Clock, ExternalLink, FileText, ListTodo, Mail } from "lucide-react";
import type { DriveCitation, ExecutionReceipt, SuggestedAction } from "@/lib/types";
import { ActionReviewCard, type EditableProposal } from "./assistant/ActionReviewCard";

function sanitizeEmailBody(raw: string): string {
  return (raw || "")
    .replace(/<!--\[if[^\]]*\]>(?:<!-->)?/gi, "")
    .replace(/<!\[if[^\]]*\]>|<!\[endif\](?:-->)?/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(?:v|w|o):[^>]+>/gi, "")
    .replace(/<(https?:\/\/[^>\s]+)>/gi, "$1")
    .replace(/[\u034f\u200b-\u200f\ufeff]+/g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== ""))
    .join("\n")
    .trim();
}

function renderTextWithShortLinks(text: string): ReactNode[] {
  const parts = text.split(/(https?:\/\/[^\s<>()]+)/g);
  return parts.map((part, idx) => {
    if (!/^https?:\/\//i.test(part)) return part;
    let label = part;
    try {
      const u = new URL(part);
      label = u.hostname.replace(/^www\./, "");
    } catch {
      label = part.slice(0, 40);
    }
    return (
      <a
        key={idx}
        href={part}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-0.5 text-ringaccent underline underline-offset-2 hover:opacity-80 break-all"
      >
        {label}
        <ExternalLink className="h-3 w-3 shrink-0" />
      </a>
    );
  });
}

function buildGmailSrcDoc(sanitizedHtml: string): string {
  const headInjection =
    '<base target="_blank" rel="noopener noreferrer">' +
    "<style>html,body{margin:0;padding:12px;background:#ffffff;color:#1f1f1f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;overflow-x:hidden;}img{max-width:100%;height:auto;}table{max-width:100%!important;}</style>";
  if (/<head[^>]*>/i.test(sanitizedHtml)) {
    return sanitizedHtml.replace(/<head[^>]*>/i, (m) => `${m}${headInjection}`);
  }
  return `<!doctype html><html><head>${headInjection}</head><body>${sanitizedHtml}</body></html>`;
}

function EmailReaderCard({
  subject,
  from,
  to,
  rawText,
  rawHtml,
}: {
  subject: string;
  from: string;
  to: string;
  rawText: string;
  rawHtml?: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const [viewMode, setViewMode] = useState<"html" | "text">(rawHtml ? "html" : "text");
  const [sanitizedHtml, setSanitizedHtml] = useState("");

  useEffect(() => {
    let active = true;
    if (!rawHtml) {
      setSanitizedHtml("");
      return;
    }
    setViewMode("html");
    void import("dompurify").then((mod) => {
      if (!active) return;
      const purify = mod.default;
      const clean = purify.sanitize(rawHtml, {
        WHOLE_DOCUMENT: true,
        ADD_TAGS: ["style"],
        FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "textarea", "select", "button", "meta"],
        FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "onfocus", "srcdoc"],
      });
      setSanitizedHtml(clean);
    });
    return () => {
      active = false;
    };
  }, [rawHtml]);

  const srcDoc = useMemo(
    () => (sanitizedHtml ? buildGmailSrcDoc(sanitizedHtml) : ""),
    [sanitizedHtml]
  );

  const cleaned = sanitizeEmailBody(rawText);
  const lines = cleaned.split("\n");
  const isLong = lines.length > 10 || cleaned.length > 650;
  const displayText =
    !expanded && isLong
      ? `${lines.slice(0, 10).join("\n").slice(0, 650).trim()}…`
      : cleaned;

  return (
    <div className="w-full rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 md:p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1.5 flex-1">
          <div className="flex items-start gap-2.5">
            <Mail className="mt-0.5 h-4 w-4 text-ringaccent shrink-0" />
            <h3 className="text-sm font-semibold text-white leading-snug">{subject}</h3>
          </div>
          {(from || to) && (
            <div className="space-y-0.5 pl-6 text-xs text-zinc-400">
              {from && <p className="truncate">From: {from}</p>}
              {to && <p className="truncate">To: {to}</p>}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {rawHtml && (
            <button
              type="button"
              onClick={() => setViewMode((v) => (v === "html" ? "text" : "html"))}
              className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              {viewMode === "html" ? "Plain text" : "Rich view"}
            </button>
          )}
          {(viewMode === "html" && srcDoc) || isLong ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              {expanded ? "Compact" : "Expand"}
            </button>
          ) : null}
        </div>
      </div>

      {viewMode === "html" && srcDoc ? (
        <div className="overflow-hidden rounded-xl border border-zinc-700 bg-white">
          <iframe
            title={subject}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            srcDoc={srcDoc}
            className={`w-full border-0 bg-white transition-[height] duration-150 ${
              expanded ? "h-[780px]" : "h-[540px]"
            }`}
          />
        </div>
      ) : (
        <div className="border-t border-zinc-800 pt-3 text-sm leading-relaxed text-zinc-200 whitespace-pre-wrap break-words">
          {cleaned ? renderTextWithShortLinks(displayText) : "(Empty message)"}
        </div>
      )}
    </div>
  );
}

function decodeSnippet(text: string) {
  const named: Record<string, string> = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " "};
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (match, key: string) => {
    if (!key.startsWith("#")) return named[key.toLowerCase()] ?? match;
    const code = key[1].toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

export type Proposal = EditableProposal;
export type ToolResultPayload = { action: string; data: any };
export type Line = {
  who: string;
  text?: string;
  result?: ToolResultPayload;
  citations?: DriveCitation[];
  suggested_actions?: SuggestedAction[];
  receipt?: ExecutionReceipt;
};

function headerVal(headers: Array<{ name: string; value: string }> | undefined, key: string): string {
  return headers?.find((h) => h.name.toLowerCase() === key.toLowerCase())?.value || "";
}

function formatEventTime(slot: { dateTime?: string; date?: string } | undefined): string {
  if (!slot) return "";
  const raw = slot.dateTime || slot.date;
  if (!raw) return "";
  if (!slot.dateTime) return raw;
  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? raw
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function MemorySourcesCard({ items }: { items: any[] }) {
  const [open, setOpen] = useState(false);
  const cleanMemory = (raw: unknown) => {
    const filtered = String(raw || "")
      .split(/\r?\n/)
      .filter((ln) => !ln.startsWith("Tool [") && !/^You: Read .* reference: /.test(ln))
      .join("\n")
      .trim();
    return sanitizeEmailBody(filtered || String(raw || ""));
  };

  const cleanedItems = items
    .map((m) => ({ ...m, excerpt: cleanMemory(m?.text) }))
    .filter((m) => m.excerpt);

  if (cleanedItems.length === 0) return null;

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-1 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 transition-colors duration-150"
      >
        <Brain className="h-3.5 w-3.5 text-ringaccent" />
        {open ? `Hide memory sources (${cleanedItems.length})` : `Memory sources (${cleanedItems.length})`}
      </button>

      {open && (
        <div className="mt-2 divide-y divide-zinc-800 rounded-xl border border-zinc-800 bg-zinc-900/50 px-3.5">
          {cleanedItems.map((m: any, idx: number) => {
            const clipped = m.excerpt.length > 360 ? `${m.excerpt.slice(0, 360).trim()}…` : m.excerpt;
            return (
              <div key={idx} className="py-3 space-y-1">
                {typeof m.score === "number" && (
                  <span className="text-[11px] font-medium text-ringaccent">
                    {Math.round(m.score * 100)}% match
                  </span>
                )}
                <p className="text-xs text-zinc-300 whitespace-pre-wrap break-words leading-relaxed">
                  {renderTextWithShortLinks(clipped)}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ToolResultCard({
  action,
  data,
  onFollowUp,
  disabled,
}: {
  action: string;
  data: any;
  onFollowUp: (prompt: string, label: string) => void;
  disabled: boolean;
}) {


  const renderBody = () => {
    if ((action === "mail_list" || action === "mail_search") && Array.isArray(data)) {
      if (data.length === 0) return <p className="text-xs text-zinc-400">No matching emails found.</p>;
      return (
        <div className="divide-y divide-zinc-800">
          {data.map((m: any, position: number) => {
            const headers = m?.payload?.headers;
            const subject = headerVal(headers, "Subject") || "(No subject)";
            const from = headerVal(headers, "From");
            const date = headerVal(headers, "Date");
            return (
              <div
                key={m.id}
                className="py-4 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail className="h-4 w-4 text-ringaccent shrink-0" />
                    <span className="font-medium text-sm text-white truncate">{position + 1}. {subject}</span>
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onFollowUp(`Read email reference: ${m.id}`, "Read email " + (position + 1))}
                    className="shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent transition-colors disabled:opacity-50"
                  >
                    Read
                  </button>
                </div>
                {from && <p className="text-xs text-zinc-400 truncate">{from}</p>}
                {m.snippet && <p className="text-xs text-zinc-300 line-clamp-2">{decodeSnippet(m.snippet)}</p>}
                {date && <p className="text-xs text-zinc-400">{date}</p>}
              </div>
            );
          })}
        </div>
      );
    }

    if (action === "mail_read" || action === "draft_read") {
      const subject = headerVal(data?.headers, "Subject") || "(No subject)";
      const from = headerVal(data?.headers, "From");
      const to = headerVal(data?.headers, "To");
      return (
        <EmailReaderCard
          subject={subject}
          from={from}
          to={to}
          rawText={data?.text || ""}
          rawHtml={data?.html}
        />
      );
    }

    if (action === "draft_list") {
      const drafts = data?.drafts || [];
      if (drafts.length === 0) return <p className="text-xs text-zinc-400">No drafts found.</p>;
      return (
        <div className="space-y-2">
          {drafts.map((d: any, position: number) => (
            <div
              key={d.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Mail className="h-4 w-4 text-ringaccent shrink-0" />
                <span className="text-xs text-zinc-300 truncate">Draft {position + 1}</span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onFollowUp(`Read draft reference: ${d.id}`, "Read draft " + (position + 1))}
                className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent"
              >
                Read
              </button>
            </div>
          ))}
        </div>
      );
    }

    if (action === "calendar_list") {
      const items = data?.items || [];
      if (items.length === 0) return <p className="text-xs text-zinc-400">No upcoming events.</p>;
      return (
        <div className="divide-y divide-zinc-800">
          {items.map((ev: any, position: number) => (
            <div
              key={ev.id}
              className="flex items-start justify-between gap-3 py-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-ringaccent shrink-0" />
                  <span className="font-medium text-sm text-white truncate">
                    {position + 1}. {ev.summary || "Untitled event"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {formatEventTime(ev.start)}
                  {ev.end ? ` — ${formatEventTime(ev.end)}` : ""}
                </p>
              </div>
              {ev.htmlLink && (
                <a
                  href={ev.htmlLink}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:border-ringaccent hover:text-ringaccent"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ))}
        </div>
      );
    }

    if (action === "drive_search") {
      const files = data?.files || [];
      if (files.length === 0) return <p className="text-xs text-zinc-400">No Drive files found.</p>;
      return (
        <div className="divide-y divide-zinc-800">
          {files.map((f: any, position: number) => (
            <div
              key={f.id}
              className="flex items-center justify-between gap-3 py-4"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-ringaccent shrink-0" />
                  <span className="font-medium text-sm text-white truncate">{position + 1}. {f.name}</span>
                </div>
                <p className="text-xs text-zinc-400 truncate">{f.mimeType}</p>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onFollowUp(`Read Drive file reference: ${f.id}`, "Read file " + (position + 1))}
                className="shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent"
              >
                Read
              </button>
            </div>
          ))}
        </div>
      );
    }

    if (action === "drive_read") {
      const sizeBytes = Number(data?.size || 0);
      const sizeLabel =
        sizeBytes >= 1024 * 1024
          ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
          : sizeBytes >= 1024
            ? `${Math.round(sizeBytes / 1024)} KB`
            : sizeBytes > 0
              ? `${sizeBytes} B`
              : "";
      return (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="h-4 w-4 text-ringaccent shrink-0" />
              <h3 className="font-semibold text-sm text-white truncate">{data?.name || "Drive file"}</h3>
              {sizeLabel && <span className="text-xs text-zinc-400 shrink-0">{sizeLabel}</span>}
            </div>
            {typeof data?.webViewLink === "string" && data.webViewLink && (
              <a
                href={data.webViewLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors shrink-0"
              >
                Open in Drive
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <div className="border-t border-zinc-800 pt-2.5 text-sm text-zinc-200 whitespace-pre-wrap break-words max-h-96 overflow-y-auto">
            {data?.text || "(Binary or non-text file)"}
          </div>
        </div>
      );
    }

    if (action === "task_lists") {
      const lists = data?.lists || [];
      if (lists.length === 0) return <p className="text-xs text-zinc-400">No Google Task lists found.</p>;
      return (
        <div className="divide-y divide-zinc-800">
          {lists.map((l: any, idx: number) => (
            <div key={l.id || idx} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <ListTodo className="h-4 w-4 text-ringaccent shrink-0" />
                <span className="text-sm font-medium text-white truncate">{l.title}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {l.is_default && (
                  <span className="rounded-md border border-ringaccent/30 bg-ringaccent/10 px-2 py-0.5 text-[11px] text-ringaccent">
                    Default
                  </span>
                )}
                {l.selected && (
                  <span className="rounded-md border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[11px] text-zinc-300">
                    Synced
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (action === "task_list" || action === "task_search") {
      const items = data?.items || [];
      if (items.length === 0) return <p className="text-xs text-zinc-400">No matching tasks found.</p>;
      return (
        <div className="divide-y divide-zinc-800">
          {items.map((t: any, position: number) => {
            const done = t.status === "done";
            const inProgress = t.status === "in_progress";
            return (
              <div key={t.id || position} className="flex items-start justify-between gap-3 py-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {done ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 text-ringaccent shrink-0" />
                  ) : inProgress ? (
                    <Clock className="mt-0.5 h-4 w-4 text-amber-400 shrink-0" />
                  ) : (
                    <Circle className="mt-0.5 h-4 w-4 text-zinc-500 shrink-0" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <p className={`text-sm font-medium leading-snug ${done ? "line-through text-zinc-400" : "text-white"}`}>
                      {position + 1}. {t.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                      <span>{done ? "Done" : inProgress ? "In progress" : "To do"}</span>
                      {t.due_date && <span>· Due {t.due_date}</span>}
                      {t.google_tasklist_title && <span>· {t.google_tasklist_title}</span>}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    if (action === "task_sync") {
      return (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5 text-xs text-zinc-300">
          Synced Google Tasks ({data?.pushed_google ?? 0} pushed, {data?.created_local ?? 0} added, {data?.updated_local ?? 0} updated).
        </div>
      );
    }

    if (action === "memory_search" && Array.isArray(data)) {
      return <MemorySourcesCard items={data} />;
    }

    if (
      action === "calendar_create" ||
      action === "calendar_update" ||
      action === "calendar_delete" ||
      action === "draft_create" ||
      action === "draft_update" ||
      action === "draft_delete" ||
      action === "mail_send" ||
      action === "mail_trash" ||
      action === "drive_create" ||
      action === "drive_rename" ||
      action === "drive_trash" ||
      action === "task_create" ||
      action === "task_update" ||
      action === "task_complete" ||
      action === "task_reopen" ||
      action === "task_delete" ||
      action === "task_move"
    ) {
      const label = data?.summary || data?.name || data?.subject || data?.title;
      return label ? (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-300">
          {String(label)}
        </div>
      ) : null;
    }

    return (
      <div className="py-4 text-xs text-zinc-300 space-y-1">
        {data && typeof data === "object" ? (
          Object.entries(data)
            .filter(([k]) => k !== "id")
            .map(([k, v]) => (
              <div key={k} className="flex gap-2 break-all">
                <span className="font-medium text-zinc-400">{k}:</span>
                <span>{typeof v === "string" ? v : JSON.stringify(v)}</span>
              </div>
            ))
        ) : (
          <span>{String(data)}</span>
        )}
      </div>
    );
  };

  return <div className="w-full min-w-0 [overflow-wrap:anywhere]">{renderBody()}</div>;
}

export function ActionReview({
  proposal,
  busy,
  decide,
}: {
  proposal: Proposal;
  busy: boolean;
  decide: (choice: "confirm" | "cancel", editedArgs?: Record<string, string>) => void;
}) {
  return (
    <ActionReviewCard
      proposal={proposal}
      busy={busy}
      onConfirm={(editedArgs) => decide("confirm", editedArgs)}
      onCancel={() => decide("cancel")}
    />
  );
}
