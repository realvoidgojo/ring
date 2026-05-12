"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, Plus } from "lucide-react";

const faqs = [
  {
    q: "Is my data private?",
    a: "100% privacy-first. We use local encryption and secure processing. You own your memories; we never sell or train on your private data.",
  },
  {
    q: "Does Ring work offline?",
    a: "Voice capture works fully offline. Your memories will sync securely once you're back online, ensuring no moment is lost due to connectivity.",
  },
  {
    q: "What integrations do you have?",
    a: "We currently support Google Mail and Calendar. Notion and Slack integrations are launching soon, with a public API for custom workflows.",
  },
  {
    q: "Can I delete memories?",
    a: "Yes, you have full control. You can delete specific conversation snippets or wipe your entire memory graph at any time with a single click.",
  },
  {
    q: "Is there a free trial?",
    a: "Yes, we have a forever-free starter plan for individual users to experience the power of temporal memory before scaling up.",
  },
  {
    q: "How does 'Temporal Intelligence' work?",
    a: "Ring's engine models human forgetting curves, surfacing information when it's most likely to be relevant based on your current calendar and activity.",
  },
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
