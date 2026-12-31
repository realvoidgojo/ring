"use client";

import { GoogleSignIn } from "@/components/GoogleSignIn";
import Link from "next/link";
import dynamic from "next/dynamic";

const Dither = dynamic(() => import("@/components/Dither"), { ssr: false });

export default function LoginPage() {
  return (
    <div className="relative min-h-screen text-white flex flex-col items-center justify-center p-6 overflow-hidden">
      {/* 3D Background Effect */}
      <Dither
        waveColor={[0.0, 0.698, 0.612]} // Branding Teal #00b29c

        disableAnimation={false}
        enableMouseInteraction={true}
        mouseRadius={0.8}
        colorNum={4}
        pixelSize={2}
        waveAmplitude={0.4}
        waveFrequency={4.5}
        waveSpeed={0.05}
      />

      {/* Darken center behind login copy on mobile where there is no cursor hover */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 md:hidden"
        style={{
          background:
            "radial-gradient(ellipse 80% 60% at 50% 50%, rgba(0, 0, 0, 0.9) 0%, rgba(0, 0, 0, 0.68) 55%, rgba(0, 0, 0, 0) 100%)",
        }}
      />

      <div className="relative z-10 flex flex-col items-center max-w-2xl text-center space-y-12 pointer-events-none">
        <div></div>

        <div className="space-y-6">
          <h1 className="text-5xl font-semibold tracking-tight md:text-7xl text-white">
            Ring
          </h1>

          <p className="text-base md:text-xl text-zinc-400 leading-relaxed max-w-md mx-auto">
            <span className="sm:hidden">Voice to tasks, reminders, and memory.</span>
            <span className="hidden sm:inline">Turn conversations into tasks, reminders, and memory.</span>
          </p>
        </div>

        <div className="flex flex-col items-center gap-8 pt-4 w-full max-w-sm scale-in pointer-events-auto">
          <GoogleSignIn />

          <div className="flex flex-col items-center gap-4">
            <div className="flex items-center gap-2 text-zinc-500 text-sm">

              <Link href="/demo" className="text-zinc-300 hover:text-white underline underline-offset-4 transition-colors">
                Try the demo
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div className="absolute bottom-8 left-0 right-0 z-10 flex justify-center pointer-events-none">
        <div className="flex items-center gap-6 text-xs text-zinc-500 pointer-events-auto">
          <Link href="/privacy" className="hover:text-zinc-300 transition-colors duration-150">Privacy Policy</Link>
          <Link href="/terms" className="hover:text-zinc-300 transition-colors duration-150">Terms of Service</Link>
        </div>
      </div>
    </div>
  );
}
