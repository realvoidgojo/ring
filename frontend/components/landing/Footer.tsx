"use client";

import Link from "next/link";

const GITHUB_URL = "https://github.com/realvoidgojo/ring";

export default function Footer() {
  return (
    <footer className="py-20 bg-black border-t border-white/[0.06]">
      <div className="max-w-6xl mx-auto px-6">
        <div className="flex flex-col md:flex-row justify-between items-start gap-12 mb-16">
          <div className="space-y-4">
            <div className="text-2xl font-bold text-white tracking-tighter">Ring</div>
            <p className="text-sm text-white/45 leading-relaxed max-w-sm font-mono">
              Bringing semantic memory to every knowledge worker. Capturing the subtle context of your daily workflow.
            </p>
          </div>

          <div className="flex items-center gap-8 text-xs font-mono text-white/50">
            <Link href="/demo" className="hover:text-white transition-colors">
              Demo
            </Link>
            <Link href="/login" className="hover:text-white transition-colors">
              Get Started
            </Link>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-white transition-colors"
            >
              GitHub
            </a>
          </div>
        </div>

        <div className="pt-10 border-t border-white/[0.06] flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="text-[10px] font-bold text-white/30 uppercase tracking-[0.3em]">
            © 2026 Ring AI. All rights reserved.
          </div>
          <div className="flex gap-8 text-[10px] font-bold text-white/30 uppercase tracking-[0.3em]">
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
