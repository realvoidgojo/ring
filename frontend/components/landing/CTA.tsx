"use client";

import { motion } from "framer-motion";
import { ArrowRight, Mic } from "lucide-react";
import Link from "next/link";

export default function CTA() {
  return (
    <section className="py-40 bg-black relative overflow-hidden">
      {/* Background Glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1000px] h-[1000px] bg-ring-green/10 blur-[150px] rounded-full pointer-events-none" />

      <div className="container mx-auto px-6 relative z-10">
        <div className="max-w-4xl mx-auto text-center">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8 }}
            className="p-16 rounded-[3rem] border border-white/10 bg-white/[0.02] backdrop-blur-xl"
          >
            <h2 className="text-4xl md:text-6xl font-bold text-white mb-8 tracking-tight leading-tight">
              Ready to Never Forget <br /> Context Again?
            </h2>
            <p className="text-xl text-white/50 mb-12 max-w-2xl mx-auto font-mono tracking-tight">
              Join early users who are reclaiming 23 minutes of their day with their memory co-pilot.
            </p>
            
            <div className="flex flex-col items-center gap-8">
              <Link
                href="/login"
                className="group relative px-10 py-5 bg-ring-green text-black font-bold rounded-full overflow-hidden transition-all hover:shadow-[0_0_50px_rgba(0,178,156,0.5)] active:scale-95"
              >
                <span className="relative z-10 flex items-center gap-3 text-lg uppercase tracking-widest">
                  Start Free Now
                </span>
              </Link>
              
              <div className="flex items-center gap-6 text-[10px] font-bold text-white/20 uppercase tracking-[0.3em]">
                <span>No credit card</span>
                <span className="w-1 h-1 bg-white/10 rounded-full" />
                <span>No setup</span>
                <span className="w-1 h-1 bg-white/10 rounded-full" />
                <span>Just voice</span>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
