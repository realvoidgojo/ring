"use client";

import { motion } from "framer-motion";
import { Mic, Brain, History, ArrowRight } from "lucide-react";

const steps = [
  {
    number: "1",
    title: "Voice-First Capture",
    description: "Speak naturally. Zero friction. Ring captures everything without getting in your way.",
    icon: Mic,
  },
  {
    number: "2",
    title: "Semantic Understanding",
    description: "Extract decisions, people, and commitments. Build a neural map of your context.",
    icon: Brain,
  },
  {
    number: "3",
    title: "Temporal Intelligence",
    description: "Understand when to remind. Surface the right context at the perfect moment.",
    icon: History,
  },
];

export default function HowItWorks() {
  return (
    <section className="py-32 bg-black relative overflow-hidden">
      <div className="container mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
          className="text-center mb-24"
        >
          <h2 className="text-xs font-bold tracking-[0.5em] text-ring-green uppercase mb-6">Process</h2>
          <h3 className="text-3xl md:text-5xl font-bold text-white tracking-tight">Ring Thinks Differently</h3>
          <p className="text-white/40 mt-6 max-w-2xl mx-auto font-mono text-sm tracking-tight">
            Ring doesn&apos;t just remember—it understands *when* to remind.
          </p>
        </motion.div>

        <div className="relative flex flex-col md:flex-row items-center justify-center gap-12 md:gap-4 max-w-6xl mx-auto">
          {steps.map((step, index) => (
            <div key={index} className="flex flex-col md:flex-row items-center flex-1">
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: index * 0.2 }}
                className="flex flex-col items-center text-center p-8 bg-ringcard border border-ringborder rounded-3xl relative z-10 w-full"
              >
                <div className="w-12 h-12 rounded-full bg-ring-green text-black flex items-center justify-center font-bold text-lg mb-8 shadow-[0_0_20px_rgba(0,178,156,0.3)]">
                  {step.number}
                </div>
                <h4 className="text-xl font-bold text-white mb-4 tracking-tight">{step.title}</h4>
                <p className="text-white/50 text-sm leading-relaxed max-w-[240px]">
                  {step.description}
                </p>
              </motion.div>

              {index < steps.length - 1 && (
                <div className="hidden md:flex items-center justify-center flex-1 px-4">
                  {/* Arrow removed */}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
