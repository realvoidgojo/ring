"use client";

import Image from "next/image";
import Link from "next/link";
import robot from "@/assets/robot_hand_left.webp";
import human from "@/assets/human_hand_right.webp";
import HeroDitherBg from "./HeroDitherBg";
import Ring3D from "./Ring3D";

export default function Hero() {
  return (
    <section className="relative flex min-h-[90svh] flex-col items-center justify-center overflow-hidden bg-black pt-28 sm:min-h-svh sm:pt-32">
      <HeroDitherBg />
      <div className="relative z-10 px-4 text-center">
        <h1 className="text-[clamp(2.75rem,11vw,4rem)] font-bold leading-[1.04] tracking-[-0.05em] text-white sm:text-[min(8vw,7rem)]">
          Your Memory <span className="whitespace-nowrap">Co-Pilot</span>
        </h1>
        <p className="mt-6 font-mono text-[clamp(.8125rem,3.8vw,1rem)] leading-relaxed text-white/70 lg:text-lg">
          Capture conversations naturally.<br />
          Surface context at the right moment.
        </p>
        <Link
          href="/demo"
          className="mt-8 inline-flex min-h-12 items-center rounded-full bg-ring-green px-10 text-xs font-bold uppercase tracking-[0.2em] text-black transition-colors hover:bg-teal-300 focus-visible:outline-offset-4"
        >
          Try the demo
        </Link>
      </div>

      {/* Both index fingertips sit 57% down their source artwork. */}
      <div className="relative mt-8 aspect-[25/8] w-[180%] shrink-0 sm:mt-0 sm:w-[125%] lg:w-full">
        <Image src={robot} alt="" priority unoptimized draggable={false}
          className="pointer-events-none absolute left-0 top-1/2 w-[45%] -translate-y-[57%]" />
        <Image src={human} alt="" priority unoptimized draggable={false}
          className="pointer-events-none absolute right-0 top-1/2 w-[45%] -translate-y-[57%]" />
        <Ring3D />
      </div>
    </section>
  );
}
