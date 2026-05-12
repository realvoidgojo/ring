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

      <div className="relative z-10 flex flex-col items-center max-w-2xl text-center space-y-12 pointer-events-none">
        <div></div>

        <div className="space-y-6">
          <div className="relative group">
            <h1 className="text-6xl font-black tracking-tighter md:text-9xl bg-gradient-to-b from-white via-white to-white/20 bg-clip-text text-transparent animate-heading-glow">
              Ring AI
            </h1>
          </div>

          <p className="text-lg md:text-2xl text-zinc-400 font-medium leading-relaxed max-w-md mx-auto scale-in">
            A high-fidelity digital soulmate. <br />
            Capturing context, automating life.
          </p>
        </div>

        <div className="flex flex-col items-center gap-8 pt-4 w-full max-w-sm scale-in pointer-events-auto">
          <GoogleSignIn />

          <div className="flex flex-col items-center gap-4">
            <div className="flex items-center gap-2 text-zinc-500 text-sm">
              <span>or</span>
              <Link href="/dashboard" className="text-zinc-300 hover:text-white underline underline-offset-4 transition-colors">
                explore dashboard demo
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Footer / Legal Links */}
      <div className="absolute bottom-10 left-0 right-0 z-10 flex flex-col items-center gap-4 pointer-events-none">
        <div className="flex items-center gap-6 text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-600 pointer-events-auto">
          <Link href="/privacy" className="hover:text-zinc-400 transition-colors">Privacy Policy</Link>
          <div className="w-1 h-1 rounded-full bg-zinc-800" />
          <Link href="/terms" className="hover:text-zinc-400 transition-colors">Terms of Service</Link>
        </div>
      </div>
    </div>
  );
}
