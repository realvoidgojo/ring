"use client";

import Link from "next/link";
import { Twitter, Linkedin, Github, Send } from "lucide-react";

export default function Footer() {
  return (
    <footer className="py-24 bg-black border-t border-white/5">
      <div className="container mx-auto px-6">
        <div className="flex flex-col md:flex-row justify-between items-start gap-16 mb-24">
          {/* Logo & Mission */}
          <div className="space-y-8">
            <div className="text-2xl font-bold text-white tracking-tighter">Ring</div>
            <p className="text-sm text-white/40 leading-relaxed max-w-sm font-mono">
              Bringing semantic memory to every knowledge worker. Capturing the subtle context of your daily workflow.
            </p>
          </div>
        </div>

        <div className="pt-12 border-t border-white/5 flex flex-col md:flex-row items-center justify-between gap-8">
          <div className="text-[10px] font-bold text-white/20 uppercase tracking-[0.3em]">
            © 2026 Ring AI. All rights reserved.
          </div>
          <div className="flex gap-8 text-[10px] font-bold text-white/20 uppercase tracking-[0.3em]">
            <Link href="/privacy" className="hover:text-white transition-colors">Privacy</Link>
            <Link href="/terms" className="hover:text-white transition-colors">Terms</Link>
            <Link href="#" className="hover:text-white transition-colors">Cookies</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
