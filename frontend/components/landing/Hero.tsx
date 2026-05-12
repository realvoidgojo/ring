"use client";

import Image from "next/image";
import Link from "next/link";
import { motion } from "framer-motion";
import dynamic from "next/dynamic";



export default function Hero() {
  return (
    <section className="relative min-h-screen flex flex-col items-center justify-center pt-20 bg-black overflow-hidden">
      {/* Top Content: Headline & Subheadline */}
      <div className="container mx-auto px-6 text-center z-20 mb-4">
        <motion.h1
          initial="hidden"
          animate="visible"
          variants={{
            hidden: { opacity: 0 },
            visible: {
              opacity: 1,
              transition: {
                staggerChildren: 0.12,
                delayChildren: 0.3,
              },
            },
          }}
          className="text-4xl md:text-8xl font-bold text-white mb-6 tracking-tight flex flex-wrap justify-center gap-x-4"
        >
          {"Your Memory Co-Pilot".split(" ").map((word, i) => (
            <motion.span
              key={i}
              variants={{
                hidden: { opacity: 0, y: 30 },
                visible: { opacity: 1, y: 0, transition: { duration: 0.8, ease: [0.21, 0.47, 0.32, 0.98] } },
              }}
            >
              {word}
            </motion.span>
          ))}
        </motion.h1>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1, delay: 1.2 }}
          className="text-sm md:text-xl text-white/60 mb-12 tracking-wide leading-relaxed max-w-3xl mx-auto font-mono"
        >
          Capture conversations naturally. <br className="hidden md:block" />
          Surface context at the right moment.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.8, delay: 1.5 }}
          className="relative z-30"
        >
          <Link
            href="/login"
            className="px-10 py-4 rounded-full bg-ring-green text-xs font-bold text-black hover:shadow-[0_0_30px_rgba(0,178,156,0.4)] transition-all duration-500 uppercase tracking-[0.2em]"
          >
            Try Ring Free
          </Link>
        </motion.div>
      </div>

      {/* Visual Section: Panoramic Edge-to-Edge Trio */}
      <div className="relative w-full h-[400px] z-10 overflow-visible" style={{ marginTop: '-280px' }}>

        {/* Removed Central Ring Asset */}

        {/* Robot Hand */}
        <motion.div 
          initial={{ x: -100, opacity: 0 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 1.2, delay: 0.6 }}
          className="absolute top-[35%] -translate-y-1/4 left-0 w-[42%] md:w-[45%] lg:w-[46%] h-full"
        >
           <Image
            src="/robot_hand_left.png"
            alt="Robot hand"
            fill
            className="object-contain object-left scale-75 origin-left"
            priority
           />
        </motion.div>
        {/* Human Hand */}
        <motion.div 
          initial={{ x: 100, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 1.2, delay: 0.6 }}
          className="absolute top-[35%] -translate-y-1/4 right-0 w-[42%] md:w-[45%] lg:w-[46%] h-full"
        >
           <Image
            src="/human_hand_right.png"
            alt="Human hand"
            fill
            className="object-contain object-right scale-100 origin-right"
            priority
           />
        </motion.div>

      </div>

      {/* Background Ambience */}
      <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-full h-[50vh] bg-gradient-to-t from-ring-green/5 to-transparent pointer-events-none" />

      <div className="absolute bottom-10 left-0 right-0 flex justify-center px-10 items-center text-[10px] uppercase tracking-widest text-white/20 font-bold gap-8">
        <span>No credit card required</span>
        <span className="w-1 h-1 bg-white/10 rounded-full" />
        <span>Privacy-first</span>
        <span className="w-1 h-1 bg-white/10 rounded-full" />
        <span>Voice-native</span>
      </div>
    </section>
  );
}
