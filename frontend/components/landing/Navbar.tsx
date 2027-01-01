"use client";

import Link from "next/link";
import Wordmark from "@/components/Wordmark";

const GITHUB_URL = "https://github.com/realvoidgojo/ring";

export default function Navbar() {
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-black/75 backdrop-blur-md border-b border-white/[0.06]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2 text-xl font-bold text-white tracking-tight shrink-0">
          <Wordmark />
          <span className="hidden sm:inline px-1.5 py-[3px] text-[9px] leading-none font-mono font-medium uppercase tracking-[0.14em] rounded-[4px] border border-white/[0.12] bg-white/[0.04] text-white/55">
            Beta
          </span>
        </Link>

        <div className="flex items-center gap-4 sm:gap-6 shrink-0">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-mono uppercase tracking-wider text-white/60 hover:text-white transition-colors"
          >
            GitHub
          </a>
          <Link
            href="/login"
            className="px-4 sm:px-5 py-2 rounded-full border border-ring-green text-xs sm:text-sm font-medium text-ring-green hover:bg-ring-green hover:text-black transition-all duration-300 whitespace-nowrap"
          >
            Get Started
          </Link>
        </div>
      </div>
    </nav>
  );
}
