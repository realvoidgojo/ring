"use client";

import Link from "next/link";
import Wordmark from "@/components/Wordmark";
import FooterDitherBg from "@/components/landing/FooterDitherBg";

export default function Footer() {
  return (
    <footer className="relative py-12 md:py-20 bg-black border-t border-white/[0.06] overflow-hidden">
      <FooterDitherBg />

      <div className="relative z-10 max-w-6xl mx-auto px-6">
        <div className="mb-8 md:mb-16 space-y-3 md:space-y-4">
          <div className="text-2xl text-white"><Wordmark /></div>
          <p className="text-xs sm:text-sm text-white/45 leading-relaxed max-w-sm font-mono">
            Bringing semantic memory to every knowledge worker. Capturing the subtle context of your daily workflow.
          </p>
        </div>

        <div className="pt-6 md:pt-10 border-t border-white/[0.06] flex flex-col-reverse md:flex-row items-start md:items-center justify-between gap-4 md:gap-6">
          <div className="text-[10px] font-bold text-white/30 uppercase tracking-[0.2em] md:tracking-[0.3em]">
            © 2026 Ring AI. All rights reserved.
          </div>
          <div className="flex items-center gap-6 md:gap-8 text-[10px] font-bold text-white/30 uppercase tracking-[0.2em] md:tracking-[0.3em]">
            <Link href="/privacy" className="hover:text-white transition-colors">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-white transition-colors">
              Terms
            </Link>
            <Link href="#" className="hover:text-white transition-colors">
              Cookies
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
