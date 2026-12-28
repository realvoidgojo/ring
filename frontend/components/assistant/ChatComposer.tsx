"use client";

import { ReactNode, RefObject } from "react";
import { ArrowUp, AudioLines, Check, Mic, Plus, Square, X } from "lucide-react";

type ChatComposerProps = {
  demo?: boolean;
  demoDraft: string;
  notice: string;
  onDismissNotice: () => void;
  voicePhase: string;
  dictating: "idle" | "listening" | "finishing";
  micLevel: number;
  hasActiveRecorder: boolean;
  hasProposal: boolean;
  busy: boolean;
  canVoice: boolean;
  draft: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  sourcesSlot?: ReactNode;
  sourcesBlocked?: boolean;
  onOpenSourcePicker?: () => void;
  onDraftChange: (value: string) => void;
  onSend: (text: string) => void;
  onStartDictation: () => void;
  onStopDictation: (restore?: boolean) => void;
  onFinishDictation: (andSend?: boolean) => void;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onFinishWhisperVoiceTurn: () => void;
};

export function ChatComposer({
  demo = false,
  demoDraft,
  notice,
  onDismissNotice,
  voicePhase,
  dictating,
  micLevel,
  hasActiveRecorder,
  hasProposal,
  busy,
  canVoice,
  draft,
  textareaRef,
  sourcesSlot,
  sourcesBlocked = false,
  onOpenSourcePicker,
  onDraftChange,
  onSend,
  onStartDictation,
  onStopDictation,
  onFinishDictation,
  onStartVoice,
  onStopVoice,
  onFinishWhisperVoiceTurn,
}: ChatComposerProps) {
  const multiline = draft.includes("\n");
  const sendDisabled =
    busy ||
    sourcesBlocked ||
    !!voicePhase ||
    dictating === "finishing" ||
    (!draft.trim() && dictating !== "listening");
  return (
    <div className="mx-auto w-full max-w-3xl px-3 md:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 shrink-0 space-y-2">
      {demoDraft && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm whitespace-pre-wrap break-words">
          <div className="mb-1 text-xs font-medium text-zinc-400">Sample draft</div>
          {demoDraft}
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          <span>{notice}</span>
          <button type="button" onClick={onDismissNotice} aria-label="Dismiss notice">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {voicePhase && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="font-medium text-ringaccent shrink-0">{voicePhase}</span>
            {voicePhase === "Listening…" && (
              <div className="h-1.5 flex-1 max-w-[160px] overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-ringaccent transition-all duration-100"
                  style={{ width: `${Math.max(8, micLevel)}%` }}
                />
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {voicePhase === "Listening…" && hasActiveRecorder && (
              <button
                type="button"
                onClick={onFinishWhisperVoiceTurn}
                className="rounded-lg bg-zinc-800 px-2.5 py-1 text-zinc-200 hover:bg-zinc-700"
              >
                Send now
              </button>
            )}
            <button
              type="button"
              onClick={onStopVoice}
              className="inline-flex items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 text-red-200 hover:bg-red-500/25"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          </div>
        </div>
      )}

      {!hasProposal && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (sourcesBlocked) return;
            if (dictating === "listening") {
              onFinishDictation(true);
            } else {
              onSend(draft);
            }
          }}
          className="rounded-2xl border border-zinc-700/80 bg-zinc-900/95 px-3 py-2 focus-within:border-zinc-500 transition-colors duration-150"
        >
          {!demo && sourcesSlot}

          {dictating !== "idle" && (
            <div className="flex items-center justify-between gap-2 pb-2 mb-1 border-b border-zinc-800 text-xs">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <span className="font-medium text-ringaccent shrink-0">
                  {dictating === "finishing" ? "Finishing…" : "Listening…"}
                </span>
                <div className="h-1.5 flex-1 max-w-[140px] overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-ringaccent transition-all duration-100"
                    style={{ width: `${Math.max(8, micLevel)}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onStopDictation(true)}
                  aria-label="Cancel dictation"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={dictating === "finishing"}
                  onClick={() => onFinishDictation(false)}
                  aria-label="Finish dictation"
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-800 text-white hover:bg-zinc-700 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          <div className={demo && !multiline ? "flex items-end gap-2" : "flex flex-col gap-1"}>
            <textarea
              ref={textareaRef}
              rows={1}
              maxLength={4000}
              disabled={busy || !!voicePhase || dictating === "finishing"}
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (sourcesBlocked || busy) return;
                  if (dictating === "listening") {
                    onFinishDictation(true);
                  } else if (draft.trim()) {
                    onSend(draft);
                  }
                }
              }}
              aria-label="Message"
              placeholder={dictating === "listening" ? "Speak now…" : "Ask anything"}
              className={`ring-scroll min-w-0 max-h-40 resize-none overflow-y-auto bg-transparent py-2 pl-1 pr-2 text-sm leading-relaxed text-white placeholder:text-zinc-500 focus:outline-none disabled:opacity-60 ${demo && !multiline ? "flex-1" : "w-full"}`}
            />

            <div className={demo ? "flex items-center gap-1 shrink-0 self-end pb-0.5" : "flex items-center justify-between gap-2 pt-0.5"}>
              {!demo && (
                <button
                  type="button"
                  disabled={busy || !!voicePhase || dictating !== "idle"}
                  onClick={onOpenSourcePicker}
                  className="-ml-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors duration-150 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add sources
                </button>
              )}

              <div className="flex items-center gap-1 shrink-0">
                {canVoice && dictating === "idle" && !voicePhase && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onStartDictation}
                      aria-label="Dictate"
                      title="Dictate"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150 disabled:opacity-50"
                    >
                      <Mic className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onStartVoice}
                      aria-label="Hands-free voice (Free)"
                      title="Hands-free voice (Free — uses browser + Groq)"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150 disabled:opacity-50"
                    >
                      <AudioLines className="h-4 w-4" />
                    </button>
                  </>
                )}

                <button
                  type="submit"
                  aria-label="Send"
                  disabled={sendDisabled}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:bg-zinc-200 transition-colors duration-150 disabled:bg-zinc-800 disabled:text-zinc-500"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
