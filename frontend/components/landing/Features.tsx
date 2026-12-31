"use client";

const decayStages = [
  { label: "Fresh", window: "Today", weight: "1.00x", barClass: "w-full bg-ring-green" },
  { label: "Recent", window: "7 days", weight: "0.78x", barClass: "w-4/5 bg-ring-green/70" },
  { label: "Aging", window: "30 days", weight: "0.42x", barClass: "w-2/5 bg-ring-green/40" },
  { label: "Archived", window: "90+ days", weight: "0.15x", barClass: "w-1/6 bg-white/25" },
];

export default function Features() {
  return (
    <section className="py-24 sm:py-32 bg-black border-t border-white/[0.06]">
      <div className="max-w-5xl mx-auto px-6">
        <div className="max-w-2xl mb-20">
          <p className="text-xs font-mono uppercase tracking-[0.28em] text-ring-green mb-4">
            Capabilities
          </p>
          <h2 className="text-3xl md:text-5xl font-bold text-white tracking-tight">
            Engineered for Recall
          </h2>
        </div>

        <div className="space-y-24">
          {/* Feature 1: Temporal Memory */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
            <div className="md:col-span-6 space-y-5">
              <p className="text-xs font-mono uppercase tracking-[0.22em] text-ring-green">
                Temporal Memory
              </p>
              <h3 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                Context ranked by meaning and time.
              </h3>
              <p className="text-white/60 leading-relaxed text-sm sm:text-base">
                Ring ranks memory candidates and selected Drive passages using BM25 plus 768-dimensional pgvector cosine similarity via Reciprocal Rank Fusion. Fresh context carries higher priority while older details recede naturally instead of cluttering today&apos;s recall.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-mono text-white/55">
                <span className="px-2.5 py-1 rounded border border-white/[0.08] bg-ringcard">
                  BM25 + pgvector RRF
                </span>
                <span className="px-2.5 py-1 rounded border border-white/[0.08] bg-ringcard">
                  Time-decay weighting
                </span>
                <span className="px-2.5 py-1 rounded border border-white/[0.08] bg-ringcard">
                  Persona &amp; memory graph
                </span>
              </div>
            </div>

            <div className="md:col-span-6">
              <div className="rounded-xl bg-ringcard border border-white/[0.08] p-6 space-y-4">
                <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-white/40 border-b border-white/[0.06] pb-3">
                  <span>Temporal Decay Index</span>
                  <span>RRF Score Weight</span>
                </div>
                <div className="space-y-3.5">
                  {decayStages.map((stage) => (
                    <div key={stage.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-white/85">
                          {stage.label} <span className="text-white/35">· {stage.window}</span>
                        </span>
                        <span className="text-ring-green">{stage.weight}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                        <div className={`h-full rounded-full ${stage.barClass}`} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Feature 2: Pre-Call Context Brief */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
            <div className="md:col-span-6 md:order-2 space-y-5">
              <p className="text-xs font-mono uppercase tracking-[0.22em] text-ring-green">
                Pre-Call Context Brief
              </p>
              <h3 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                Walk into every meeting briefed.
              </h3>
              <p className="text-white/60 leading-relaxed text-sm sm:text-base">
                Before a call starts, Ring pulls together past decisions, open email asks, and Drive references tied to the attendees so you never spend the first ten minutes catching up.
              </p>
            </div>

            <div className="md:col-span-6 md:order-1">
              <div className="rounded-xl bg-ringcard border border-white/[0.08] p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                  <span className="text-xs font-mono uppercase tracking-wider text-ring-green">
                    3:00 PM · Architecture Sync
                  </span>
                  <span className="text-[11px] font-mono text-white/40">10m before</span>
                </div>
                <ul className="space-y-2.5 text-sm text-white/75">
                  <li className="flex items-start gap-2.5">
                    <span className="text-ring-green font-mono text-xs mt-0.5">01</span>
                    <span>Last decision: pgvector HNSW index enabled on memory_vectors.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="text-ring-green font-mono text-xs mt-0.5">02</span>
                    <span>Open ask from Alex: confirm Drive-only OAuth scopes.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="text-ring-green font-mono text-xs mt-0.5">03</span>
                    <span>Cited doc: Q4_Strategy.pptx (Slide 4).</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Feature 3: Decision Replay */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
            <div className="md:col-span-6 space-y-5">
              <p className="text-xs font-mono uppercase tracking-[0.22em] text-ring-green">
                Decision Replay
              </p>
              <h3 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                Trace why a decision was made.
              </h3>
              <p className="text-white/60 leading-relaxed text-sm sm:text-base">
                Jump back to the exact conversation or document chunk behind a milestone—plus review every proposed Workspace mutation on an explicit confirmation card before it runs.
              </p>
            </div>

            <div className="md:col-span-6">
              <div className="rounded-xl bg-ringcard border border-white/[0.08] p-6 space-y-4">
                <div className="text-[11px] font-mono uppercase tracking-wider text-white/40">
                  Recorded Decision · April 12, 2026
                </div>
                <blockquote className="text-sm font-mono text-white/80 leading-relaxed">
                  &ldquo;Keep Drive parsing scoped to user-selected files and require one-time confirmation before sending mail.&rdquo;
                </blockquote>
                <div className="pt-2 flex items-center justify-between text-xs font-mono text-white/45 border-t border-white/[0.06]">
                  <span>Source: Engineering Sync</span>
                  <span className="text-ring-green">Verified in memory</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
