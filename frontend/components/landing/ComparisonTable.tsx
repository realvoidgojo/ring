"use client";

import { motion } from "framer-motion";
import { Check, X } from "lucide-react";

const features = [
  "Voice-First Native",
  "Personal Memory Graph",
  "Temporal Intelligence",
  "Decision Audit Trail",
  "Proactive Context Injection",
  "Privacy-First (Local)",
  "Multi-Channel Support",
];

export default function ComparisonTable() {
  return (
    <section className="py-32 bg-black">
      <div className="container mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
          className="text-center mb-20"
        >
          <h2 className="text-xs font-bold tracking-[0.5em] text-ring-green uppercase mb-6">Comparison</h2>
          <h3 className="text-3xl md:text-5xl font-bold text-white tracking-tight mb-4">Why Ring Wins</h3>
          <p className="text-white/40 font-mono text-[10px] uppercase tracking-widest">
            Ring owns the voice + personal knowledge vertical.
          </p>
        </motion.div>

        <div className="max-w-4xl mx-auto overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-white/5">
                <th className="py-8 text-left text-[10px] font-bold text-white/20 uppercase tracking-[0.3em]">Feature</th>
                <th className="py-8 text-center px-4">
                  <div className="bg-ring-green/10 border border-ring-green/50 px-4 py-2 rounded-lg inline-block">
                    <span className="text-sm font-bold text-ring-green tracking-widest uppercase">Ring</span>
                  </div>
                </th>
                <th className="py-8 text-center px-4 text-[10px] font-bold text-white/20 uppercase tracking-widest">OpenClaw</th>
                <th className="py-8 text-center px-4 text-[10px] font-bold text-white/20 uppercase tracking-widest">ChatGPT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {features.map((feature, i) => (
                <tr key={i} className="group hover:bg-white/[0.02] transition-colors">
                  <td className="py-6 text-sm font-medium text-white/60 group-hover:text-white transition-colors">{feature}</td>
                  <td className="py-6 text-center">
                    <div className="flex justify-center">
                      <div className="text-ring-green font-bold text-xs uppercase tracking-widest">Yes</div>
                    </div>
                  </td>
                  <td className="py-6 text-center">
                    <div className="flex justify-center text-white/10">—</div>
                  </td>
                  <td className="py-6 text-center">
                    <div className="flex justify-center text-white/10">—</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
