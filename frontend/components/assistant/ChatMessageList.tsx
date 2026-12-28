"use client";

import { RefObject } from "react";
import type { SuggestedAction } from "@/lib/types";
import { ActionReview, ToolResultCard, type Line, type Proposal } from "../ToolCards";
import { MarkdownText } from "../MarkdownText";
import { ExecutionReceiptCard } from "./ExecutionReceiptCard";
import { SourceCitationsList } from "./SourceCitation";
import { SuggestedActions } from "./SuggestedActions";

const QUICK_PROMPTS = [
  "Check recent emails",
  "What is on my calendar?",
  "Search my memory",
  "Draft an email",
];

type ChatMessageListProps = {
  demo: boolean;
  lines: Line[];
  busy: boolean;
  voicePhase: string;
  dictating: "idle" | "listening" | "finishing";
  proposal?: Proposal;
  logRef: RefObject<HTMLDivElement | null>;
  bottomRef: RefObject<HTMLDivElement | null>;
  followRef: RefObject<boolean>;
  onSend: (text: string, label?: string) => void;
  onDecide: (choice: "confirm" | "cancel", editedArgs?: Record<string, string>) => void;
  onSelectSuggestion?: (suggestion: SuggestedAction) => void;
};

export function ChatMessageList({
  demo,
  lines,
  busy,
  voicePhase,
  dictating,
  proposal,
  logRef,
  bottomRef,
  followRef,
  onSend,
  onDecide,
  onSelectSuggestion,
}: ChatMessageListProps) {
  return (
    <div
      ref={logRef}
      role="log"
      aria-label="Conversation"
      onScroll={(e) => {
        const list = e.currentTarget;
        followRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 56;
      }}
      className="ring-thread flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 md:px-6"
    >
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col py-6">
        {lines.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center py-8 space-y-6">
            <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-white">
              {demo ? "Try Ring" : "What can I help with?"}
            </h1>
            {demo ? (
              <p className="text-sm text-zinc-400">
                Let&apos;s draft a sample email. What should the subject be?
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2 max-w-xl">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={busy || !!voicePhase || dictating !== "idle"}
                    onClick={() => onSend(q)}
                    className="rounded-full border border-zinc-800 bg-zinc-900/70 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-white transition-colors duration-150 disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {lines.map((line, i) => {
              if (line.who === "You") {
                return (
                  <div key={i} className="flex justify-end">
                    <div className="max-w-[85%] md:max-w-[75%] rounded-2xl bg-zinc-800 px-4 py-2.5 text-sm leading-relaxed text-zinc-100 whitespace-pre-wrap break-words">
                      {line.text}
                    </div>
                  </div>
                );
              }
              return (
                <div key={i} className="flex flex-col items-start space-y-2">
                  {line.receipt ? (
                    <ExecutionReceiptCard receipt={line.receipt} citations={line.citations} />
                  ) : line.result ? (
                    <ToolResultCard
                      action={line.result.action}
                      data={line.result.data}
                      disabled={busy || !!proposal || !!voicePhase}
                      onFollowUp={(prompt, label) => onSend(prompt, label)}
                    />
                  ) : (
                    <div className="w-full space-y-2">
                      {line.text ? (
                        <>
                          <MarkdownText text={line.text} citations={line.citations} />
                          <SourceCitationsList citations={line.citations} />
                          {!demo && onSelectSuggestion && (
                            <SuggestedActions
                              suggestions={line.suggested_actions}
                              disabled={busy || !!proposal || !!voicePhase}
                              onSelect={onSelectSuggestion}
                            />
                          )}
                        </>
                      ) : (
                        <span className="text-sm text-zinc-400">{busy ? "…" : ""}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {proposal && <ActionReview proposal={proposal} busy={busy} decide={onDecide} />}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </div>
  );
}
