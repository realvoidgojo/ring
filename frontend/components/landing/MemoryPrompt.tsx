"use client";

import { useState } from "react";

interface SourceItem {
  label: string;
  detail: string;
}

interface PromptExample {
  chip: string;
  query: string;
  answer: string;
  sources: SourceItem[];
}

const EXAMPLES: PromptExample[] = [
  {
    chip: "Summarize Q4 deck",
    query: "Summarize Q4 deck",
    answer:
      "The Q4 strategy deck sets the ARR target at $2.4M, moves onboarding to self-serve Workspace OAuth, and schedules the enterprise security review for November.",
    sources: [
      {
        label: "Q4_Strategy.pptx · Slide 4",
        detail: "Google Drive · Slide 4 & 9 — Finalized Q4 ARR target ($2.4M) and self-serve rollout timeline.",
      },
      {
        label: "Budget_2026.xlsx · Sheet 2",
        detail: "Google Drive · Sheet 2 (B2:F18) — Operating buffer aligned with Q4 forecast.",
      },
    ],
  },
  {
    chip: "Prep my 3pm call",
    query: "Prep my 3pm call",
    answer:
      "Your 3:00 PM API Sync is with Alex Chen. Yesterday he emailed asking to confirm Drive-only OAuth scopes and review the latency benchmark before signing off.",
    sources: [
      {
        label: "Google Calendar · 3:00 PM",
        detail: "Today, 3:00 PM – 3:30 PM · API Sync with Alex Chen.",
      },
      {
        label: "Gmail · Re: API Sync",
        detail: "Thread from Alex Chen · Requested Drive OAuth scope confirmation and p95 latency numbers.",
      },
    ],
  },
  {
    chip: "Tasks from Maya",
    query: "Tasks from Maya",
    answer:
      "Maya left two open items: share the updated onboarding copy by Friday and review the Drive parser pull request. Both are queued in Google Tasks.",
    sources: [
      {
        label: "Google Tasks · 2 open",
        detail: "Synced tasks assigned from Maya's latest thread · Due Friday.",
      },
      {
        label: "Gmail · Launch checklist",
        detail: "Thread sent by Maya yesterday at 4:18 PM · Awaiting confirmation.",
      },
    ],
  },
];

export default function MemoryPrompt() {
  const [mode, setMode] = useState<"ask" | "voice">("ask");
  const [query, setQuery] = useState(EXAMPLES[0].query);
  const [result, setResult] = useState<PromptExample>(EXAMPLES[0]);
  const [activeSource, setActiveSource] = useState<SourceItem | null>(null);

  function selectExample(ex: PromptExample) {
    setQuery(ex.query);
    setResult(ex);
    setActiveSource(null);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setActiveSource(null);

    const lower = trimmed.toLowerCase();
    if (lower.includes("q4") || lower.includes("deck")) {
      setResult(EXAMPLES[0]);
      return;
    }
    if (lower.includes("3pm") || lower.includes("call") || lower.includes("meeting")) {
      setResult(EXAMPLES[1]);
      return;
    }
    if (lower.includes("maya") || lower.includes("task")) {
      setResult(EXAMPLES[2]);
      return;
    }

    setResult({
      chip: trimmed,
      query: trimmed,
      answer: `Searched temporal memory and connected Google Workspace for "${trimmed}". Matched 2 relevant references ready to review before taking action.`,
      sources: [
        {
          label: "Google Drive · Matched",
          detail: `Indexed Drive passages retrieved via BM25 + pgvector for "${trimmed}".`,
        },
        {
          label: "Temporal Memory · Recent",
          detail: `High-recency conversation context referencing "${trimmed}".`,
        },
      ],
    });
  }

  return (
    <section id="prompt" className="py-24 sm:py-32 px-6 bg-black border-t border-white/[0.06]">
      <div className="max-w-2xl mx-auto">
        <div className="rounded-xl bg-ringcard border border-white/[0.08] overflow-hidden">
          {/* Top Bar: Mode Toggle + Example Prompts */}
          <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06]">
            <div className="inline-flex items-center bg-black p-0.5 rounded-lg border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setMode("ask")}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  mode === "ask"
                    ? "bg-white/[0.1] text-white"
                    : "text-white/50 hover:text-white"
                }`}
              >
                Ask
              </button>
              <button
                type="button"
                onClick={() => setMode("voice")}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  mode === "voice"
                    ? "bg-ring-green text-black font-semibold"
                    : "text-white/50 hover:text-white"
                }`}
              >
                Voice
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.chip}
                  type="button"
                  onClick={() => selectExample(ex)}
                  className="px-2.5 py-1 rounded-md text-xs font-mono text-white/55 hover:text-white hover:bg-white/[0.06] transition-colors"
                >
                  {ex.chip}
                </button>
              ))}
            </div>
          </div>

          {/* Input Row */}
          <form onSubmit={handleSubmit} className="px-5 py-4 flex items-center gap-3">
            {mode === "voice" && (
              <div className="flex items-center gap-1 h-5 shrink-0 pr-1" aria-hidden="true">
                <span className="w-0.5 h-2.5 bg-ring-green rounded-full animate-pulse" />
                <span className="w-0.5 h-4 bg-ring-green rounded-full animate-pulse" />
                <span className="w-0.5 h-5 bg-ring-green rounded-full animate-pulse" />
                <span className="w-0.5 h-3 bg-ring-green rounded-full animate-pulse" />
              </div>
            )}

            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                mode === "voice"
                  ? "Speak naturally or type a Workspace command..."
                  : "Ask across Gmail, Calendar, Tasks, Drive, or memory..."
              }
              className="w-full bg-transparent text-sm sm:text-[15px] text-white placeholder:text-white/35 focus:outline-none"
            />

            <button
              type="submit"
              className="shrink-0 px-3.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-ring-green hover:text-black text-xs font-medium text-white transition-colors"
            >
              Ask
            </button>
          </form>

          {/* Grounded Response & Clickable Sources */}
          <div className="px-5 pt-4 pb-5 bg-black/50 border-t border-white/[0.06]">
            <p className="text-sm sm:text-[15px] text-white/90 leading-relaxed">
              {result.answer}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {result.sources.map((src) => {
                const isSelected = activeSource?.label === src.label;
                return (
                  <button
                    key={src.label}
                    type="button"
                    onClick={() => setActiveSource(isSelected ? null : src)}
                    className={`px-2.5 py-1 rounded-md text-xs font-mono border transition-colors ${
                      isSelected
                        ? "border-ring-green/60 bg-ring-green/10 text-ring-green"
                        : "border-white/[0.08] bg-white/[0.04] text-white/60 hover:text-white hover:bg-white/[0.08]"
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>

            {activeSource && (
              <div className="mt-3 px-3.5 py-2.5 rounded-lg bg-ringcard border border-white/[0.08] text-xs font-mono text-white/65 leading-relaxed">
                {activeSource.detail}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
