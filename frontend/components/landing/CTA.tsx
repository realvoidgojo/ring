"use client";

import Link from "next/link";

export default function CTA() {
  return (
    <section className="py-24 sm:py-36 bg-black border-t border-white/[0.06]">
      <div className="max-w-3xl mx-auto px-6 text-center">
        <h2 className="text-3xl sm:text-5xl font-bold text-white tracking-tight mb-5">
          Never lose the thread.
        </h2>
        <p className="text-sm sm:text-base text-white/55 font-mono max-w-xl mx-auto mb-10 leading-relaxed">
          Start with your Google Workspace memory co-pilot or explore the scripted demo.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-4">
          <Link
            href="/login"
            className="px-8 py-3.5 rounded-full bg-ring-green text-black text-xs font-bold uppercase tracking-[0.18em] hover:brightness-110 transition-all"
          >
            Get Started
          </Link>
          <Link
            href="/demo"
            className="px-7 py-3.5 rounded-full border border-white/15 text-xs font-mono uppercase tracking-[0.16em] text-white/80 hover:text-white hover:border-white/35 transition-all"
          >
            Try Demo
          </Link>
        </div>
      </div>
    </section>
  );
}
