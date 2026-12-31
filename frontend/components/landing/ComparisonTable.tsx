"use client";

const rows = [
  {
    capability: "Voice & Chat Continuity",
    ring: "Shared memory across voice and chat",
    gemini: "Separate per-app sidebar prompts",
    mem: "Text-first note workspace",
  },
  {
    capability: "Temporal Memory",
    ring: "Decay-weighted recall + decision replay",
    gemini: "Stateless session context",
    mem: "Static document archive",
  },
  {
    capability: "Retrieval Architecture",
    ring: "Hybrid BM25 + 768-d pgvector RRF",
    gemini: "Workspace keyword & file search",
    mem: "Note-level vector lookup",
  },
  {
    capability: "Workspace Actions",
    ring: "Gmail, Calendar, Tasks, and Drive",
    gemini: "Drafts inside active Google app",
    mem: "Read-only / no Workspace sync",
  },
  {
    capability: "Execution Safety",
    ring: "Explicit review card before mutating",
    gemini: "Manual copy-paste by user",
    mem: "No external action execution",
  },
  {
    capability: "Source Transparency",
    ring: "Open source on GitHub · Scoped Drive OAuth",
    gemini: "Closed proprietary platform",
    mem: "Closed proprietary platform",
  },
];

export default function ComparisonTable() {
  return (
    <section className="py-24 sm:py-32 bg-black border-t border-white/[0.06]">
      <div className="max-w-5xl mx-auto px-6">
        <div className="max-w-2xl mb-14">
          <p className="text-xs font-mono uppercase tracking-[0.28em] text-ring-green mb-4">
            Comparison
          </p>
          <h2 className="text-3xl md:text-5xl font-bold text-white tracking-tight mb-4">
            Why Ring Wins
          </h2>
          <p className="text-sm sm:text-base text-white/55 font-mono leading-relaxed">
            Built specifically for voice-first recall, temporal context, and confirmed Google Workspace actions.
          </p>
        </div>

        {/* Compact mobile cards (no horizontal scroll clipping) */}
        <div className="md:hidden space-y-3">
          {rows.map((row) => (
            <div
              key={row.capability}
              className="rounded-xl border border-white/[0.08] bg-ringcard overflow-hidden"
            >
              <div className="px-4 py-2.5 border-b border-white/[0.06] text-[11px] font-mono uppercase tracking-wider text-white/60">
                {row.capability}
              </div>
              <div className="divide-y divide-white/[0.05] text-xs">
                <div className="px-4 py-2.5 bg-ring-green/[0.06] flex items-baseline justify-between gap-4">
                  <span className="font-mono uppercase tracking-wider text-[10px] text-ring-green shrink-0">
                    Ring
                  </span>
                  <span className="text-white font-medium text-right">{row.ring}</span>
                </div>
                <div className="px-4 py-2 flex items-baseline justify-between gap-4">
                  <span className="font-mono uppercase tracking-wider text-[10px] text-white/40 shrink-0">
                    Gemini
                  </span>
                  <span className="text-white/55 text-right">{row.gemini}</span>
                </div>
                <div className="px-4 py-2 flex items-baseline justify-between gap-4">
                  <span className="font-mono uppercase tracking-wider text-[10px] text-white/40 shrink-0">
                    Mem / Notion
                  </span>
                  <span className="text-white/55 text-right">{row.mem}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Full desktop comparison table */}
        <div className="hidden md:block overflow-x-auto border border-white/[0.08] rounded-xl bg-ringcard">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08]">
                <th className="py-5 px-5 text-[11px] font-mono uppercase tracking-[0.2em] text-white/40">
                  Capability
                </th>
                <th className="py-5 px-5 text-[11px] font-mono uppercase tracking-[0.2em] text-ring-green bg-ring-green/[0.06]">
                  Ring
                </th>
                <th className="py-5 px-5 text-[11px] font-mono uppercase tracking-[0.2em] text-white/50">
                  Gemini in Workspace
                </th>
                <th className="py-5 px-5 text-[11px] font-mono uppercase tracking-[0.2em] text-white/50">
                  Mem / Notion AI
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {rows.map((row) => (
                <tr key={row.capability} className="hover:bg-white/[0.02] transition-colors">
                  <td className="py-4 px-5 font-medium text-white/90">{row.capability}</td>
                  <td className="py-4 px-5 text-white bg-ring-green/[0.04] font-medium">
                    {row.ring}
                  </td>
                  <td className="py-4 px-5 text-white/50">{row.gemini}</td>
                  <td className="py-4 px-5 text-white/50">{row.mem}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
