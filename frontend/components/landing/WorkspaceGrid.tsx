"use client";

import { Mail, Calendar, CheckCircle2, FileText } from "lucide-react";

const apps = [
  {
    name: "Gmail",
    description: "Search threads, summarize decisions, and review drafts before sending.",
    icon: Mail,
  },
  {
    name: "Calendar",
    description: "Check upcoming schedules, prep meetings, and confirm new events.",
    icon: Calendar,
  },
  {
    name: "Tasks",
    description: "Sync spoken commitments two-way with your Google Task lists.",
    icon: CheckCircle2,
  },
  {
    name: "Drive",
    description: "Retrieve cited answers directly from the documents you select.",
    icon: FileText,
  },
];

export default function WorkspaceGrid() {
  return (
    <section className="py-24 sm:py-32 px-6 bg-black border-t border-white/[0.06]">
      <div className="max-w-5xl mx-auto">
        <div className="max-w-xl mb-16">
          <p className="text-xs font-mono uppercase tracking-[0.28em] text-ring-green mb-4">
            Google Workspace
          </p>
          <h2 className="text-3xl sm:text-4xl font-bold text-white tracking-tight mb-3">
            One memory. Always in sync.
          </h2>
          <p className="text-sm sm:text-base text-white/55 font-mono">
            Connected via scoped Google OAuth with explicit confirmation before any write action.
          </p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-8 sm:gap-10">
          {apps.map((app) => {
            const Icon = app.icon;
            return (
              <div key={app.name} className="space-y-2 sm:space-y-3">
                <Icon className="w-5 h-5 text-ring-green" strokeWidth={1.6} />
                <h3 className="text-sm sm:text-base font-semibold text-white">{app.name}</h3>
                <p className="text-xs sm:text-sm text-white/55 leading-relaxed">
                  {app.description}
                </p>
              </div>
            );
          })}
        </div>

        <div className="mt-16 pt-8 border-t border-white/[0.06] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs font-mono text-white/45">
          <span>PDF · PPTX · XLSX · DOCX · MD · TXT · CSV · ODT</span>
          <span>Reads only the Drive files you explicitly select.</span>
        </div>
      </div>
    </section>
  );
}
