"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, Plus } from "lucide-react";

const faqs = [
  { q: "Can I try Ring without signing in?", a: "Yes. The guided demo uses scripted replies and keeps the sample draft in this tab. It sends no email." },
  { q: "Does voice work offline?", a: "Browser speech recognition may use an online service. Live AI replies and connected apps need internet access." },
  { q: "Which apps can I connect?", a: "After signing in, connect Google Calendar, Drive, Gmail or Notion in My Apps. Review proposed actions before confirming them." },
  { q: "What happens to my conversations?", a: "You can save browser conversations to your account. Vapi calls save automatically when they end. Ring uses AI providers to extract tasks and memories." },
  { q: "Do I need Vapi credits?", a: "Browser voice and typing work without Vapi. Optional Vapi calls use credits." },
];

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section className="py-32 bg-black">
      <div className="container mx-auto px-6 max-w-3xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8 }}
          className="text-center mb-20"
        >
          <h2 className="text-xs font-bold tracking-[0.5em] text-ring-green uppercase mb-6">Support</h2>
          <h3 className="text-3xl md:text-5xl font-bold text-white tracking-tight">Frequently Asked</h3>
        </motion.div>

        <div className="space-y-4">
          {faqs.map((faq, i) => (
            <div key={i} className="border-b border-white/5 last:border-0">
              <button
                onClick={() => setOpenIndex(openIndex === i ? null : i)}
                className="w-full py-6 flex items-center justify-between text-left group"
              >
                <span className="text-lg font-medium text-white/80 group-hover:text-white transition-colors">{faq.q}</span>
                <div className={`p-2 text-[10px] font-bold uppercase tracking-widest text-white/20 group-hover:text-ring-green transition-all ${openIndex === i ? 'text-ring-green' : ''}`}>
                  {openIndex === i ? 'Close' : 'View'}
                </div>
              </button>
              <AnimatePresence>
                {openIndex === i && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.3 }}
                    className="overflow-hidden"
                  >
                    <p className="pb-8 text-white/50 leading-relaxed font-mono text-sm max-w-2xl">
                      {faq.a}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
