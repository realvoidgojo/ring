"use client";

import { useState } from "react";

const faqs = [
  {
    q: "Can I try Ring without signing in?",
    a: "Yes. The guided demo at /demo uses scripted replies and keeps the sample draft in your browser tab without sending email or requiring keys.",
  },
  {
    q: "Can Ring access files on my computer?",
    a: "No. Ring only reads the Google Drive files you explicitly choose in Add sources (up to 20 documents, across PDF, PPTX, XLSX, DOCX, Markdown, CSV, ODT, and TXT).",
  },
  {
    q: "Do voice and chat share the same temporal memory?",
    a: "Yes. Completed turns are indexed into the same BM25 + 768-d pgvector memory layer so you can speak on the move and follow up in chat.",
  },
  {
    q: "Does Ring act on Gmail or Calendar automatically?",
    a: "No. Ring prepares a short-lived action review card first. You inspect every field and explicitly confirm before Gmail, Calendar, Tasks, or Drive is modified.",
  },
  {
    q: "Do I need Vapi credits?",
    a: "No. Browser speech recognition and typed chat work without Vapi. Optional Vapi voice calls are billed separately if configured.",
  },
];

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section className="py-24 sm:py-32 bg-black border-t border-white/[0.06]">
      <div className="max-w-3xl mx-auto px-6">
        <div className="mb-12">
          <p className="text-xs font-mono uppercase tracking-[0.28em] text-ring-green mb-4">
            Questions
          </p>
          <h2 className="text-3xl md:text-4xl font-bold text-white tracking-tight">
            Frequently Asked
          </h2>
        </div>

        <div className="divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
          {faqs.map((faq, i) => {
            const isOpen = openIndex === i;
            return (
              <div key={faq.q}>
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  className="w-full py-5 flex items-center justify-between gap-6 text-left group"
                >
                  <span className="text-base font-medium text-white/85 group-hover:text-white transition-colors">
                    {faq.q}
                  </span>
                  <span className="font-mono text-lg text-white/40 group-hover:text-ring-green transition-colors shrink-0">
                    {isOpen ? "−" : "+"}
                  </span>
                </button>
                {isOpen && (
                  <p className="pb-6 text-sm text-white/55 leading-relaxed font-mono max-w-2xl">
                    {faq.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
