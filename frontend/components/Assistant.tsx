"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Brain, ChevronDown, ChevronUp, ListChecks, Phone, Volume2, VolumeX } from "lucide-react";
import { RingVoiceButton } from "./RingVoiceButton";
import {
  createConversation,
  listWorkflows,
  postAuthenticated,
  reindexConversation,
  streamAssistantTurn,
  updateConversation,
  type WorkflowView,
} from "@/lib/api";
import { getRealUserId } from "@/lib/user";
import { type Line, type Proposal } from "./ToolCards";
import { ChatMessageList } from "./assistant/ChatMessageList";
import { ChatComposer } from "./assistant/ChatComposer";
import { WorkflowPanel } from "./assistant/WorkflowPanel";
import { useVoiceSession } from "./assistant/useVoiceSession";
import { turnHistory, formatToolContext } from "@/lib/voice";

type ExtractedSummary = {
  tasks: Array<{ id: string; title: string; status: string }>;
  reminders: Array<{ id: string; title: string; remind_at: string }>;
  memories: Array<{ id?: string; node_type?: string; text?: string; summary?: string }>;
};

type MemoryStatus = "idle" | "saving" | "saved" | "unsaved" | "index" | "profile";

function memoryState(index?: string | null, profile?: string | null, error?: string | null): MemoryStatus {
  if (index === "failed" || error) return "index";
  if (profile === "failed") return "profile";
  return index === "indexed" ? "saved" : "idle";
}

export function Assistant({
  tag = "chat",
  demo = false,
  initialConversationId,
  initialLines,
  initialDialogue,
  initialSummary,
  extractedSummary,
  initialIndexStatus,
  initialIndexError,
  initialPersonaStatus,
}: {
  tag?: string;
  demo?: boolean;
  initialConversationId?: string;
  initialLines?: Line[];
  initialDialogue?: string[];
  initialSummary?: string;
  extractedSummary?: ExtractedSummary;
  initialIndexStatus?: string;
  initialIndexError?: string | null;
  initialPersonaStatus?: string;
}) {
  const [mode, setMode] = useState<"chat" | "vapi">("chat");
  const [lines, setLines] = useState<Line[]>(initialLines ?? []);
  const [draft, setDraft] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [demoDraft, setDemoDraft] = useState("");
  const [conversationId, setConversationId] = useState<string | undefined>(initialConversationId);
  const initialMemory = memoryState(initialIndexStatus, initialPersonaStatus, initialIndexError);
  const [memoryStatus, setMemoryStatus] = useState<MemoryStatus>(initialMemory);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [memoryStatus, initialConversationId]);
  const [showExtracted, setShowExtracted] = useState(false);
  const [showWorkflows, setShowWorkflows] = useState(false);
  const [historyStatus, setHistoryStatus] = useState<"loading" | "ready" | "error">("loading");
  const historyRequested = useRef(false);
  const [workflows, setWorkflows] = useState<WorkflowView[]>([]);

  const dialogue = useRef<string[]>(initialDialogue ?? []);
  const linesRef = useRef<Line[]>(initialLines ?? []);
  const draftRef = useRef("");
  const conversationIdRef = useRef<string | undefined>(initialConversationId);
  const pendingSave = useRef(Promise.resolve(true));
  const mounted = useRef(true);
  const bottom = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const voiceRef = useRef<ReturnType<typeof useVoiceSession> | null>(null);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  useEffect(() => {
    draftRef.current = draft;
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  useEffect(() => {
    conversationIdRef.current = initialConversationId;
    setConversationId(initialConversationId);
    setLines(initialLines ?? []);
    linesRef.current = initialLines ?? [];
    dialogue.current = initialDialogue ?? [];
    setProposal(undefined);
    setNotice("");
    setMemoryStatus(initialMemory);
  }, [initialConversationId, initialLines, initialDialogue, initialMemory]);

  useEffect(() => {
    const list = log.current;
    if (!list || !follow.current) return;
    list.scrollTop = list.scrollHeight;
  }, [lines, proposal]);

  const persistThread = useCallback(
    (nextLines: Line[], nextDialogue: string[]) => {
      if (demo || !nextDialogue.length) return;
      const transcript = nextDialogue.join("\n");
      const options = { messages: nextLines, extract: true };
      setMemoryStatus("saving");
      const save: Promise<boolean> = pendingSave.current.then(async () => {
        try {
          const id = conversationIdRef.current;
          const result = id
            ? await updateConversation(id, { ...options, transcript })
            : await createConversation((await getRealUserId()) || "", transcript, [tag], options);
          const savedId = result?.conversation?.id;
          if (!savedId) throw new Error("Missing conversation ID");
          conversationIdRef.current = savedId;
          if (!mounted.current) return true;
          if (!id) {
            setConversationId(savedId);
            if (window.location.pathname === "/dashboard") {
              window.history.replaceState(null, "", "/dashboard/conversations/" + savedId);
            }
          }
          if (pendingSave.current === save) {
            setMemoryStatus(memoryState(result.indexing_status, result.persona_status, result.ai_error_type));
          }
          window.dispatchEvent(new CustomEvent("ring:conversations-updated"));
          return true;
        } catch {
          if (mounted.current && pendingSave.current === save) {
            setMemoryStatus("unsaved");
          }
          return false;
        }
      });
      pendingSave.current = save;
      return save;
    },
    [demo, tag]
  );

  const send = useCallback(
    async (text: string, label?: string) => {
      const message = text.trim();
      if (!message) return;
      setBusy(true);
      setDraft("");
      setNotice("");
      follow.current = true;
      if (voiceRef.current?.isVoiceActive()) voiceRef.current.setVoicePhase("Thinking…");

      const userLine: Line = { who: "You", text: label ?? message };
      const previousLines = linesRef.current;
      const previousDialogueLength = dialogue.current.length;
      const placeholderIndex = previousLines.length + 1;
      const withPlaceholder: Line[] = [...linesRef.current, userLine, { who: "Ring", text: "" }];
      setLines(withPlaceholder);
      linesRef.current = withPlaceholder;

      try {
        if (demo) {
          const step = dialogue.current.length;
          const reply =
            step === 0
              ? "Who should I address the draft to?"
              : step === 2
                ? "What would you like the message to say?"
                : "Here is your draft. Confirm below to save it in this demo.";
          if (step >= 4) {
            setProposal({
              pending: "demo",
              action: "Save sample draft",
              args: { to: dialogue.current[2], subject: dialogue.current[0], body: message },
            });
          }
          dialogue.current.push(message, reply);
          const finalLines = linesRef.current.map((l, idx) =>
            idx === placeholderIndex ? { who: "Ring", text: reply } : l
          );
          setLines(finalLines);
          linesRef.current = finalLines;
          voiceRef.current?.speak(reply, step >= 4);
          return;
        }

        let streamedText = "";
        const data = await streamAssistantTurn(
          {
            message,
            history: turnHistory(dialogue.current),
            zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
          (delta) => {
            streamedText += delta;
            setLines((prev) =>
              prev.map((l, idx) => (idx === placeholderIndex ? { who: "Ring", text: streamedText } : l))
            );
          }
        );

        let finalLines = linesRef.current.map((l, idx) =>
          idx === placeholderIndex ? { who: "Ring", text: data.reply } : l
        );
        dialogue.current.push("You: " + message, "Ring: " + data.reply);
        const stepResults = Array.isArray(data.results)
          ? data.results
          : data.result !== undefined && data.result !== null && data.action
            ? [{ action: data.action, result: data.result }]
            : [];
        for (const item of stepResults) {
          if (!item?.action || item.result === undefined || item.result === null) continue;
          const source = item.action === "memory_search" ? "Memory" : "Google";
          finalLines = [...finalLines, { who: source, result: { action: item.action, data: item.result } }];
          const ctx = formatToolContext(item.action, item.result);
          if (ctx) dialogue.current.push(ctx);
        }
        if (data.pending) setProposal(data as Proposal);
        setLines(finalLines);
        linesRef.current = finalLines;
        void persistThread(finalLines, dialogue.current);
        voiceRef.current?.speak(data.reply, !!data.pending);
      } catch (err: any) {
        voiceRef.current?.stopVoice();
        // Roll back the whole optimistic turn so retries cannot duplicate a failed message.
        dialogue.current.length = previousDialogueLength;
        setLines(previousLines);
        linesRef.current = previousLines;
        if (!label) setDraft((current) => current || message);
        setNotice(err?.message || "Could not reach Ring. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [demo, persistThread]
  );

  const voice = useVoiceSession({
    demo,
    busy,
    getDraft: () => draftRef.current,
    setDraft,
    setNotice,
    onSend: send,
    focusComposer: () => textareaRef.current?.focus(),
  });
  voiceRef.current = voice;

  useEffect(() => {
    mounted.current = true;
    const handleNewChat = (event: Event) => {
      event.preventDefault();
      voiceRef.current?.stopVoice();
      voiceRef.current?.stopDictation(false);
      void pendingSave.current.then((saved) => {
        if (saved || window.confirm("This chat hasn’t saved. Leave without saving?")) {
          window.location.assign("/dashboard");
        }
      });
    };
    window.addEventListener("ring:new-chat", handleNewChat);
    return () => {
      window.removeEventListener("ring:new-chat", handleNewChat);
      mounted.current = false;
    };
  }, [demo]);

  useEffect(() => {
    if (demo) return;
    if (!showWorkflows && historyRequested.current) return;
    if (showWorkflows) historyRequested.current = true;
    let active = true;
    setHistoryStatus("loading");
    void listWorkflows(10).then((rows) => {
      if (!active) return;
      setWorkflows(rows);
      setHistoryStatus("ready");
    }).catch(() => {
      if (active) setHistoryStatus("error");
    });
    return () => { active = false; };
  }, [demo, showWorkflows]);

  async function decide(choice: "confirm" | "cancel") {
    if (!proposal) return;
    follow.current = true;
    const executedAction = proposal.action;
    voice.stopVoice();
    setBusy(true);
    setNotice("");
    try {
      if (demo) {
        if (choice === "confirm") {
          setDemoDraft(
            `To: ${proposal.args.to}\nSubject: ${proposal.args.subject}\n\n${proposal.args.body}`
          );
        }
        dialogue.current = [];
        const replyLine: Line = {
          who: "Ring",
          text: choice === "confirm" ? "Sample draft saved in this tab." : "Cancelled.",
        };
        const nextLines = [...linesRef.current, replyLine];
        setLines(nextLines);
        linesRef.current = nextLines;
        return;
      }

      const data = await postAuthenticated(`/api/assistant/${proposal.pending}/${choice}`, {});
      if (choice === "confirm") {
        window.dispatchEvent(new CustomEvent("ring:action-completed", { detail: { action: executedAction } }));
      }
      const saved: Record<string, string> = {
        task_create: "Done — added to your tasks.",
        reminder_create: "Done — your reminder is set.",
        memory_save: "Done — saved that to your memory.",
      };
      const statusText =
        choice === "cancel" ? "No problem — cancelled." : data.reply || saved[executedAction] || "Done.";
      const additions: Line[] = [{ who: "Ring", text: statusText }];
      dialogue.current.push("Ring: " + statusText);
      if (!saved[executedAction] && data.result !== undefined && data.result !== null) {
        const source = executedAction === "memory_search" ? "Memory" : "Google";
        additions.push({ who: source, result: { action: executedAction, data: data.result } });
        const ctx = formatToolContext(executedAction, data.result);
        if (ctx) dialogue.current.push(ctx);
      }
      const nextLines = [...linesRef.current, ...additions];
      setLines(nextLines);
      linesRef.current = nextLines;
      void persistThread(nextLines, dialogue.current);
    } catch (err: any) {
      setNotice(err?.message || "Could not confirm action. Check Apps before retrying.");
    } finally {
      setBusy(false);
      setProposal(undefined);
    }
  }

  async function extractToMemory() {
    if (demo || dialogue.current.length === 0 || memoryStatus === "saving") return;
    setNotice("");
    if (conversationIdRef.current && (memoryStatus === "index" || memoryStatus === "profile")) {
      setMemoryStatus("saving");
      try {
        const result = await reindexConversation(conversationIdRef.current);
        setMemoryStatus(memoryState(result.indexing_status, result.persona_status, result.ai_error_type));
      } catch {
        setMemoryStatus(memoryStatus);
        setNotice("Couldn’t update memory. Please try again.");
      }
      return;
    }
    setMemoryStatus("saving");
    await persistThread(linesRef.current, dialogue.current);
  }

  const extractedCount =
    (extractedSummary?.tasks?.length || 0) +
    (extractedSummary?.reminders?.length || 0) +
    (extractedSummary?.memories?.length || 0);

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-[#141416] text-zinc-100">
      {!demo && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/70 px-4 md:px-6 py-2.5 shrink-0">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium text-zinc-200">
              {initialSummary || (conversationId ? "Saved chat" : "New chat")}
            </span>
            {extractedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowExtracted((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
              >
                {extractedCount} extracted
                {showExtracted ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {lines.length > 0 && mode === "chat" && memoryStatus !== "saved" && (
              <button
                type="button"
                disabled={busy || memoryStatus === "saving"}
                onClick={() => void extractToMemory()}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-60"
              >
                <Brain className="h-3.5 w-3.5" />
                {{ saving: "Saving…", unsaved: "Retry save", index: "Retry memory",
                   profile: "Retry profile update", idle: "Save to memory" }[memoryStatus]}
              </button>
            )}

            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setShowWorkflows((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
            >
              <ListChecks className="h-3.5 w-3.5" />
              Workspace checks
              {workflows.some((w) => w.status === "awaiting_approval" || w.status === "running") && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </button>

            <button
              type="button"
              onClick={voice.toggleTts}
              aria-label={voice.ttsEnabled ? "Mute spoken replies" : "Enable spoken replies"}
              title={voice.ttsEnabled ? "Mute spoken replies" : "Enable spoken replies"}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              {voice.ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => setMode("chat")}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                  mode === "chat" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"
                }`}
              >
                Chat
              </button>
              <button
                type="button"
                onClick={() => {
                  voice.stopVoice();
                  voice.stopDictation(false);
                  setMode("vapi");
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                  mode === "vapi" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"
                }`}
              >
                <Phone className="h-3 w-3" />
                Vapi
              </button>
            </div>
          </div>
        </div>
      )}

      {!demo && showWorkflows && (
        <WorkflowPanel
          onClose={() => setShowWorkflows(false)}
          historyStatus={historyStatus}
          workflows={workflows}
          onUpdated={(wf) =>
            setWorkflows((prev) => [wf, ...prev.filter((item) => item.id !== wf.id)].slice(0, 10))
          }
        />
      )}

      {showExtracted && extractedSummary && (
        <div className="border-b border-zinc-800/70 bg-zinc-900/50 px-4 md:px-6 py-3 shrink-0">
          <div className="mx-auto max-w-3xl grid gap-3 sm:grid-cols-3 text-xs">
            <div>
              <div className="font-medium text-zinc-400 mb-1">Tasks</div>
              {extractedSummary.tasks.length ? (
                <ul className="space-y-1 text-zinc-200">
                  {extractedSummary.tasks.map((t) => (
                    <li key={t.id} className="truncate">{t.title}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-zinc-500">None</p>
              )}
            </div>
            <div>
              <div className="font-medium text-zinc-400 mb-1">Reminders</div>
              {extractedSummary.reminders.length ? (
                <ul className="space-y-1 text-zinc-200">
                  {extractedSummary.reminders.map((r) => (
                    <li key={r.id} className="truncate">{r.title}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-zinc-500">None</p>
              )}
            </div>
            <div>
              <div className="font-medium text-zinc-400 mb-1">Memories</div>
              {extractedSummary.memories.length ? (
                <ul className="space-y-1 text-zinc-200">
                  {extractedSummary.memories.map((m, idx) => (
                    <li key={m.id || idx} className="truncate">{m.text || m.summary}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-zinc-500">None</p>
              )}
            </div>
          </div>
        </div>
      )}

      {!demo && mode === "vapi" ? (
        <div className="mx-auto flex w-full max-w-3xl flex-1 min-h-0 flex-col p-4 md:p-6">
          <RingVoiceButton
            onReview={(text) => {
              const prompt = text
                .split("\n")
                .filter((line) => line.startsWith("You: "))
                .map((line) => line.replace(/^You:\s*/, ""))
                .join("\n")
                .slice(-4000);
              setMode("chat");
              if (prompt) setDraft(prompt);
            }}
          />
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col">
          <ChatMessageList
            demo={demo}
            lines={lines}
            busy={busy}
            voicePhase={voice.voicePhase}
            dictating={voice.dictating}
            proposal={proposal}
            logRef={log}
            bottomRef={bottom}
            followRef={follow}
            onSend={(text, label) => void send(text, label)}
            onDecide={(choice) => void decide(choice)}
          />
          <ChatComposer
            demoDraft={demoDraft}
            notice={notice || (dismissed ? "" : memoryStatus === "unsaved" ? "Latest messages haven’t been saved. Choose Retry save before leaving."
              : memoryStatus === "index" ? "Chat saved. Ring couldn’t add it to memory." : "")}
            onDismissNotice={() => notice ? setNotice("") : setDismissed(true)}
            voicePhase={voice.voicePhase}
            dictating={voice.dictating}
            micLevel={voice.micLevel}
            hasActiveRecorder={voice.hasActiveRecorder()}
            hasProposal={!!proposal}
            busy={busy}
            canVoice={voice.canVoice}
            draft={draft}
            textareaRef={textareaRef}
            onDraftChange={setDraft}
            onSend={(text) => void send(text)}
            onStartDictation={voice.startDictation}
            onStopDictation={voice.stopDictation}
            onFinishDictation={(andSend) => void voice.finishDictation(andSend)}
            onStartVoice={voice.startHandsFreeVoice}
            onStopVoice={voice.stopVoice}
            onFinishWhisperVoiceTurn={voice.finishWhisperVoiceTurn}
          />
        </div>
      )}
    </div>
  );
}
