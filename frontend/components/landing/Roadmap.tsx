"use client";

import { motion } from "framer-motion";
import { CheckCircle2, Circle } from "lucide-react";

const phases = [
  {
    status: "Now",
    color: "text-ring-green",
    borderColor: "border-ring-green/50",
    bgColor: "bg-ring-green/5",
    items: [
      { name: "Pre-call briefs", done: true },
      { name: "Decision Replay", done: true },
      { name: "Temporal Memory", done: true },
    ],
  },
  {
    status: "Next 3 Months",
    color: "text-cyan-400",
    borderColor: "border-cyan-400/30",
    bgColor: "bg-cyan-400/5",
    items: [
      { name: "Real-time memory hints", done: false },
      { name: '"What changed?" dashboard', done: false },
      { name: "Mobile App", done: false },
      { name: "Team collaboration", done: false },
    ],
  },
  {
    status: "6+ Months",
    color: "text-white/20",
    borderColor: "border-white/10",
    bgColor: "bg-white/5",
    items: [
      { name: "AI coaching", done: false },
      { name: "Custom memory models", done: false },
    ],
  },
];

export default function Roadmap() {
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
          <h2 className="text-xs font-bold tracking-[0.5em] text-ring-green uppercase mb-6">Vision</h2>
          <h3 className="text-3xl md:text-5xl font-bold text-white tracking-tight mb-6">Product Roadmap</h3>
          <p className="text-white/40 font-mono text-sm">Shipping fast. Your feedback drives our roadmap.</p>
        </motion.div>

        <div className="relative flex flex-col md:flex-row gap-8 max-w-6xl mx-auto">
          {/* Horizontal Line for MD+ */}
          <div className="hidden md:block absolute top-10 left-0 right-0 h-[1px] bg-white/5 z-0" />
          
          {phases.map((phase, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: i * 0.1 }}
              className={`flex-1 p-8 rounded-2xl border ${phase.borderColor} ${phase.bgColor} relative z-10`}
            >
              <div className="flex items-center gap-4 mb-8">
                <div className={`w-4 h-4 rounded-full ${phase.color.replace('text', 'bg')} shadow-[0_0_10px_currentColor]`} />
                <span className={`text-xs font-bold uppercase tracking-[0.2em] ${phase.color}`}>{phase.status}</span>
              </div>
              <ul className="space-y-4">
                {phase.items.map((item, j) => (
                  <li key={j} className="flex items-center gap-3">
                    <span className={`text-sm ${item.done ? 'text-white/80' : 'text-white/40'}`}>{item.name}</span>
                  </li>
                ))}
              </ul>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
