"use client";

import { useState } from "react";
import { Sauron } from "@/components/Sauron";

const tips = [
  { label: "Meet me", pose: "ring", text: "I’m bound to the ring. Give me a task, ask about a past chat, or just start talking." },
  { label: "Voice", pose: "listen", text: "Use the waveform in chat to talk hands-free. Pause when you’re done and I’ll answer." },
  { label: "Tasks", pose: "point", text: "Tell me “Add a task to review the proposal.” Open Tasks to track it from To do to Done." },
  { label: "Memory", pose: "bow", text: "Ask “What did we decide last week?” I’ll look through your saved conversations." },
] as const;

export default function Keeper() {
  const [active, setActive] = useState(0);
  return (
    <section aria-labelledby="keeper-title" className="bg-black py-12 sm:py-20">
      <div className="mx-auto flex max-w-5xl flex-col-reverse items-center gap-6 px-4 text-center sm:flex-row sm:justify-between sm:gap-8 sm:px-6 sm:text-left">
        <div className="min-w-0 max-w-md">
          <h2 id="keeper-title">
            <span className="block text-[clamp(3.5rem,9vw,6rem)] font-bold leading-none tracking-[-0.06em]">Sauron</span>
            <span className="mt-3 block font-mono text-base text-ring-green md:text-xl">The Keeper of Memory</span>
          </h2>
          <p aria-live="polite" className="mt-6 min-h-[4.5rem] text-sm leading-6 text-zinc-300 md:text-base">
            {tips[active].text}
          </p>
          <div role="group" aria-label="Sauron’s tips" className="mt-4 flex flex-wrap justify-center gap-x-4 sm:justify-start md:gap-x-6">
            {tips.map(({ label }, i) => (
              <button key={label} type="button" aria-pressed={i === active} onClick={() => setActive(i)}
                className="border-b-2 border-transparent py-3 text-sm font-medium text-zinc-400 hover:text-white aria-pressed:border-ring-green aria-pressed:text-ring-green">
                {label}
              </button>
            ))}
          </div>
        </div>
        <Sauron pose={tips[active].pose} className="w-56 shrink-0 sm:w-[44%] motion-safe:animate-[salute_240ms_ease-out]" />
      </div>
    </section>
  );
}
