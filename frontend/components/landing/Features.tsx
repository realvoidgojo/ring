"use client";

import { motion } from "framer-motion";
import { Calendar, CheckCircle, Clock, ChevronRight, Share2, Layers } from "lucide-react";

export default function Features() {
  return (
    <section className="py-32 bg-black overflow-hidden">
      <div className="container mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
          className="text-center mb-24"
        >
          <h2 className="text-xs font-bold tracking-[0.5em] text-ring-green uppercase mb-6">Capabilities</h2>
          <h3 className="text-3xl md:text-5xl font-bold text-white tracking-tight">Engineered for Recall</h3>
        </motion.div>

        <div className="space-y-40">
          {/* Feature 1 */}
          <div className="flex flex-col md:flex-row items-center gap-20">
            <div className="flex-1 space-y-8">
              <h4 className="text-2xl font-bold text-white tracking-tight">Pre-Call Context Brief</h4>
              <p className="text-white/50 leading-relaxed text-lg max-w-lg">
                Receive a proactive intelligence brief before every meeting. Ring synthesizes past decisions and open commitments so you walk in fully prepared.
              </p>
              <ul className="space-y-4">
                {["Past decisions surfaced", "Open asks highlighted", "Key stakeholders identified"].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm text-white/70">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex-1 w-full max-w-xl">
              <motion.div 
                whileHover={{ y: -5 }}
                className="bg-ringcard border border-ringborder rounded-2xl p-6 shadow-2xl relative overflow-hidden"
              >
                <div className="flex items-center gap-2 mb-6 border-b border-white/5 pb-4">
                  <div className="w-3 h-3 rounded-full bg-red-500/20" />
                  <div className="w-3 h-3 rounded-full bg-yellow-500/20" />
                  <div className="w-3 h-3 rounded-full bg-green-500/20" />
                  <div className="ml-4 text-[10px] font-mono text-white/20 uppercase tracking-widest">Notification Engine</div>
                </div>
                <div className="bg-ring-green/10 border border-ring-green/30 p-6 rounded-xl mb-6">
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-xs font-bold text-ring-green uppercase tracking-wider">Brief ready for Board Sync</span>
                    <span className="text-[10px] text-white/30">10m before</span>
                  </div>
                  <div className="space-y-3">
                    <div className="h-2 w-3/4 bg-white/10 rounded" />
                    <div className="h-2 w-full bg-white/10 rounded" />
                    <div className="h-2 w-1/2 bg-white/10 rounded" />
                  </div>
                </div>
                <div className="space-y-4 opacity-40">
                  <div className="flex gap-4">
                    <div className="w-10 h-10 rounded bg-white/5 shrink-0" />
                    <div className="space-y-2 w-full">
                      <div className="h-2 w-1/4 bg-white/10 rounded" />
                      <div className="h-2 w-full bg-white/10 rounded" />
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>

          {/* Feature 2 */}
          <div className="flex flex-col md:flex-row-reverse items-center gap-20">
            <div className="flex-1 space-y-8">
              <h4 className="text-2xl font-bold text-white tracking-tight">Decision Replay</h4>
              <p className="text-white/50 leading-relaxed text-lg max-w-lg">
                Visualise the evolution of a project. Jump back to specific milestones and hear the exact reasoning that led to major architectural decisions.
              </p>
              <div className="p-6 bg-ringcard border border-ringborder rounded-xl">
                <p className="text-sm italic text-white/60 mb-4 font-mono leading-relaxed">
                  &ldquo;We&apos;re going with Vendor A because their API supports the temporal indexing we need for the Q3 roadmap.&rdquo;
                </p>
                <div className="text-[10px] font-bold text-ring-green uppercase tracking-widest">Decided: April 12, 2026</div>
              </div>
            </div>
            <div className="flex-1 w-full max-w-xl">
              <motion.div 
                whileHover={{ y: -5 }}
                className="bg-ringcard border border-ringborder rounded-2xl p-8 shadow-2xl"
              >
                <div className="text-xs font-bold text-white/30 uppercase tracking-[0.2em] mb-8">Timeline Visualization</div>
                <div className="relative h-2 bg-white/5 rounded-full mb-12">
                  <div className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white/20 border-4 border-black" />
                  <div className="absolute left-1/4 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-ring-green border-4 border-black shadow-[0_0_15px_rgba(0,178,156,0.5)]" />
                  <div className="absolute left-2/4 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white/20 border-4 border-black" />
                  <div className="absolute left-3/4 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white/20 border-4 border-black" />
                </div>
                <div className="bg-white/5 p-4 rounded-lg border border-white/10">
                  <h5 className="text-xs font-bold text-white mb-2">Approved Vendor Option A</h5>
                  <p className="text-[10px] text-white/40 leading-relaxed">Milestone reached after 4 stakeholders agreed on temporal indexing requirements.</p>
                </div>
              </motion.div>
            </div>
          </div>

          {/* Feature 3 */}
          <div className="flex flex-col md:flex-row items-center gap-20">
            <div className="flex-1 space-y-8">
              <h4 className="text-2xl font-bold text-white tracking-tight">Temporal Memory</h4>
              <p className="text-white/50 leading-relaxed text-lg max-w-lg">
                Our neural graph understands the decay of information. Fresh context glows with priority, while stale data naturally recedes, matching human cognition.
              </p>
              <div className="flex gap-4 flex-wrap">
                {[
                  { label: "Fresh", color: "bg-ring-green" },
                  { label: "Recent", color: "bg-ring-green/60" },
                  { label: "Stale", color: "bg-ring-green/30" },
                  { label: "Old", color: "bg-white/10" },
                ].map((tag, i) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-1 bg-white/5 rounded-full border border-white/5">
                    <div className={`w-2 h-2 rounded-full ${tag.color}`} />
                    <span className="text-[10px] font-bold text-white/40 uppercase tracking-widest">{tag.label}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex-1 w-full max-w-xl">
              <div className="relative aspect-square flex items-center justify-center">
                <div className="absolute w-full h-full bg-ring-green/5 blur-[100px] rounded-full" />
                <div className="relative w-64 h-64 border-2 border-white/5 rounded-full flex items-center justify-center">
                  <div className="w-48 h-48 border-2 border-white/10 rounded-full flex items-center justify-center">
                    <div className="w-32 h-32 border-2 border-ring-green/40 rounded-full flex items-center justify-center shadow-[0_0_50px_rgba(0,178,156,0.2)]">
                      <div className="w-16 h-16 bg-ring-green rounded-full shadow-[0_0_30px_rgba(0,178,156,0.5)] flex items-center justify-center">
                    </div>
                    </div>
                  </div>
                  {/* Floating dots */}
                  <div className="absolute top-0 right-1/4 w-4 h-4 bg-ring-green rounded-full blur-[2px]" />
                  <div className="absolute bottom-1/4 left-0 w-3 h-3 bg-ring-green/40 rounded-full blur-[1px]" />
                  <div className="absolute top-1/2 left-0 w-2 h-2 bg-white/20 rounded-full" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
