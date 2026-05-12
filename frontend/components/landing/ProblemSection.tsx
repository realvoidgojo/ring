"use client";

import { motion } from "framer-motion";
import { AlertCircle, Clock, MessageSquare, Zap } from "lucide-react";

const problems = [
  {
    title: "Context Switching",
    description: "Losing focus while jumping between disparate tasks and data silos.",
    stat: "23 minutes/day lost",
    icon: Zap,
  },
  {
    title: "Forgotten Decisions",
    description: "Struggling to recall the 'why' behind past project pivots.",
    stat: "15% productivity drop",
    icon: AlertCircle,
  },
  {
    title: "Repeated Conversations",
    description: "Explaining the same context to different stakeholders daily.",
    stat: "4 hours/week wasted",
    icon: MessageSquare,
  },
  {
    title: "Cognitive Overload",
    description: "Mental fatigue from managing too much unorganized information.",
    stat: "30% more stress",
    icon: Clock,
  },
];

export default function ProblemSection() {
  return (
    <section className="py-32 bg-black relative overflow-hidden">
      <div className="container mx-auto px-6 relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
          className="text-center mb-20"
        >
          <h2 className="text-xs font-bold tracking-[0.5em] text-ring-green uppercase mb-6">The Context Crisis</h2>
          <h3 className="text-3xl md:text-5xl font-bold text-white max-w-4xl mx-auto leading-tight tracking-tight">
            Knowledge workers waste 30% of their day recovering forgotten context.
          </h3>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-5xl mx-auto">
          {problems.map((problem, index) => (
            <motion.div
              key={index}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: index * 0.1 }}
              className="bg-ringcard border border-ringborder p-8 rounded-2xl hover:border-ring-green/30 transition-all group"
            >
              <div className="flex items-start justify-between mb-6">
                <span className="text-xs font-mono text-ring-green font-bold bg-ring-green/10 px-3 py-1 rounded-full uppercase tracking-wider">
                  {problem.stat}
                </span>
              </div>
              <h4 className="text-xl font-bold text-white mb-3 tracking-tight">{problem.title}</h4>
              <p className="text-white/50 leading-relaxed text-sm max-w-[280px]">
                {problem.description}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
      
      {/* Background decoration */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-ring-green/5 blur-[120px] rounded-full pointer-events-none" />
    </section>
  );
}
