"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Brain, ChevronDown, ChevronUp, Phone, Volume2, VolumeX } from "lucide-react";
import { RingVoiceButton } from "./RingVoiceButton";
import {
  ApiError,
  cancelAssistantAction,
  confirmAssistantAction,
  createConversation,
  postAuthenticated,
  reindexConversation,
  stageAssistantAction,
  streamAssistantTurn,
  updateConversation,
} from "@/lib/api";
import type { ChatSources as ChatSourcesData, SuggestedAction } from "@/lib/types";
import { getRealUserId } from "@/lib/user";
import { type Line, type Proposal } from "./ToolCards";
import { ChatMessageList } from "./assistant/ChatMessageList";
import { ChatComposer } from "./assistant/ChatComposer";
import { ChatSources } from "./assistant/ChatSources";
import { DriveSourcePicker } from "./assistant/DriveSourcePicker";
import { useCapabilities } from "./assistant/useCapabilities";
import { useChatSources } from "./assistant/useChatSources";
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
  initialSources,
  initialProposal,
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
  initialSources?: ChatSourcesData;
  initialProposal?: Proposal;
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
  const [proposal, setProposal] = useState<Proposal | undefined>(initialProposal);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [demoDraft, setDemoDraft] = useState("");
  const [conversationId, setConversationId] = useState<string | undefined>(initialConversationId);
  const initialMemory = memoryState(initialIndexStatus, initialPersonaStatus, initialIndexError);
  const [memoryStatus, setMemoryStatus] = useState<MemoryStatus>(initialMemory);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [memoryStatus, initialConversationId]);
  const [showExtracted, setShowExtracted] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const dialogue = useRef<string[]>(initialDialogue ?? []);
  const linesRef = useRef<Line[]>(initialLines ?? []);
  const draftRef = useRef("");
  const conversationIdRef = useRef<string | undefined>(initialConversationId);
  const firstRequest = useRef<{ message: string; id: string } | null>(null);
  const pendingSave = useRef(Promise.resolve(true));
  const mounted = useRef(true);
  const bottom = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const voiceRef = useRef<ReturnType<typeof useVoiceSession> | null>(null);
  const sources = useChatSources({
    demo,
    initialConversationId,
    conversationId,
    initialSources,
    locked: busy,
  });
  const capabilities = useCapabilities(demo);
  const getSelection = sources.getSelection;
  const refreshSourcesFromServer = sources.refreshFromServer;
  const sendBlockedReason = sources.sendBlockedReason;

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
    setProposal(initialProposal);
    setNotice("");
    setMemoryStatus(initialMemory);
  }, [initialConversationId, initialLines, initialDialogue, initialMemory, initialProposal]);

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
      if (!demo && sendBlockedReason) {
        setNotice(sendBlockedReason);
        return;
      }
      setBusy(true);
      setDraft("");
      setNotice("");
      follow.current = true;
      if (voiceRef.current?.isVoiceActive()) voiceRef.current.setVoicePhase("Thinking…");

      const currentSelection = getSelection();
      const userLine: Line = { who: "You", text: label ?? message };
      const previousLines = linesRef.current;
      const previousDialogueLength = dialogue.current.length;
      // Reloading a source chat after an interrupted first turn restores its saved user line.
      const replay = currentSelection.document_ids.length > 0 && previousLines.length === 1 &&
        previousLines[0].who === "You" && previousLines[0].text === userLine.text;
      const submitted = replay ? previousLines : [...previousLines, userLine];
      const placeholderIndex = submitted.length;
      const withPlaceholder: Line[] = [...submitted, { who: "Ring", text: "" }];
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

        // Source chats need a durable ID before the first provider request.
        // Keep the key across network failures and reuse the saved ID on retry.
        if (!conversationIdRef.current && currentSelection.document_ids.length > 0) {
          if (firstRequest.current?.message !== message) {
            firstRequest.current = { message, id: crypto.randomUUID() };
          }
          const initialPayload = { ...currentSelection, request_id: firstRequest.current.id };
          const create = pendingSave.current.then(async () => {
            if (conversationIdRef.current) return true;
            const result = await createConversation((await getRealUserId()) || "", "You: " + message, [tag], {
              messages: [userLine], extract: false, sources: initialPayload,
            });
            const id = result?.conversation?.id;
            if (!id) throw new Error("Missing conversation ID");
            conversationIdRef.current = id;
            if (mounted.current) {
              setConversationId(id);
              window.history.replaceState(null, "", "/dashboard/conversations/" + id);
              window.dispatchEvent(new CustomEvent("ring:conversations-updated"));
            }
            return true;
          });
          pendingSave.current = create.catch(() => false);
          await create;
        }
        let streamedText = "";
        const data = await streamAssistantTurn(
          {
            message,
            conversation_id: conversationIdRef.current,
            history: turnHistory(replay ? [] : dialogue.current),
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
          idx === placeholderIndex
            ? {
                who: "Ring",
                text: data.reply,
                citations: data.citations,
                suggested_actions: data.suggested_actions,
                receipt: data.receipt,
              }
            : l
        );
        if (!replay) dialogue.current.push("You: " + message);
        dialogue.current.push("Ring: " + data.reply);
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
        if (data.pending || data.action_id) {
          setProposal({
            action_id: data.action_id,
            pending: data.pending,
            target: data.target,
            action: data.action || "",
            args: data.args || {},
            citations: data.citations,
          });
        } else {
          setProposal(undefined);
        }
        setLines(finalLines);
        linesRef.current = finalLines;
        void persistThread(finalLines, dialogue.current);
        voiceRef.current?.speak(data.reply, !!(data.pending || data.action_id));
      } catch (err: any) {
        voiceRef.current?.stopVoice();
        // Roll back the whole optimistic turn so retries cannot duplicate a failed message.
        dialogue.current.length = previousDialogueLength;
        setLines(previousLines);
        linesRef.current = previousLines;
        if (!label) setDraft((current) => current || message);
        setNotice(err?.message || "Could not reach Ring. Try again.");
        if (conversationIdRef.current && currentSelection.enabled) {
          void refreshSourcesFromServer();
        }
      } finally {
        setBusy(false);
      }
    },
    [demo, getSelection, persistThread, refreshSourcesFromServer, sendBlockedReason, tag]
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

  const handleSelectSuggestion = useCallback(async (suggestion: SuggestedAction) => {
    if (demo || busy || !suggestion.action || suggestion.action === "copy") return;
    follow.current = true;
    const nextProposal: Proposal = {
      action: suggestion.action,
      args: suggestion.args || {},
      missing_fields: suggestion.missing_fields,
      citations: suggestion.citations,
    };
    setProposal(nextProposal);
    await pendingSave.current;
    if (conversationIdRef.current) {
      try {
        const staged = await stageAssistantAction({
          conversation_id: conversationIdRef.current,
          action: suggestion.action,
          args: suggestion.args || {},
          citations: suggestion.citations,
        });
        if (mounted.current) {
          setProposal((cur) =>
            cur && cur.action === staged.action
              ? { ...cur, action_id: staged.action_id }
              : cur
          );
        }
      } catch {
        /* Proposal remains editable locally and will retry staging on confirm. */
      }
    }
  }, [busy, demo]);

  async function decide(choice: "confirm" | "cancel", editedArgs?: Record<string, string>) {
    if (!proposal) return;
    follow.current = true;
    const executedAction = proposal.action;
    const currentArgs = editedArgs || proposal.args;
    voice.stopVoice();
    setBusy(true);
    setNotice("");
    try {
      if (demo) {
        if (choice === "confirm") {
          setDemoDraft(
            `To: ${currentArgs.to}\nSubject: ${currentArgs.subject}\n\n${currentArgs.body}`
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
        setProposal(undefined);
        return;
      }

      if (choice === "cancel") {
        if (proposal.action_id) {
          await cancelAssistantAction(proposal.action_id);
        } else if (proposal.pending) {
          await postAuthenticated(`/api/assistant/${proposal.pending}/cancel`, {});
        }
        const cancelLine: Line = { who: "Ring", text: "No problem — cancelled." };
        dialogue.current.push("Ring: No problem — cancelled.");
        const nextLines = [...linesRef.current, cancelLine];
        setLines(nextLines);
        linesRef.current = nextLines;
        setProposal(undefined);
        void persistThread(nextLines, dialogue.current);
        return;
      }

      let data: any;
      if (proposal.action_id) {
        data = await confirmAssistantAction(proposal.action_id, currentArgs);
      } else if (proposal.pending) {
        data = await postAuthenticated(`/api/assistant/${proposal.pending}/confirm`, {
          args: currentArgs,
        });
      } else if (conversationIdRef.current) {
        const staged = await stageAssistantAction({
          conversation_id: conversationIdRef.current,
          action: proposal.action,
          args: currentArgs,
          citations: proposal.citations,
        });
        data = await confirmAssistantAction(staged.action_id, currentArgs);
      } else {
        throw new Error("Save the conversation before confirming this action.");
      }

      window.dispatchEvent(new CustomEvent("ring:action-completed", { detail: { action: executedAction } }));
      const saved: Record<string, string> = {
        task_create: "Done — added to your tasks.",
        reminder_create: "Done — your reminder is set.",
        memory_save: "Done — saved that to your memory.",
      };
      const statusText = data.reply || saved[executedAction] || "Done.";
      const additions: Line[] = data.receipt
        ? [{ who: "Ring", receipt: data.receipt, citations: proposal.citations }]
        : [{ who: "Ring", text: statusText, citations: proposal.citations }];
      dialogue.current.push("Ring: " + statusText);
      if (data.result !== undefined && data.result !== null) {
        const ctx = formatToolContext(executedAction, data.result);
        if (ctx) dialogue.current.push(ctx);
        if (!data.receipt && !saved[executedAction]) {
          const source = executedAction === "memory_search" ? "Memory" : "Google";
          additions.push({ who: source, result: { action: executedAction, data: data.result } });
        }
      }
      const nextLines = [...linesRef.current, ...additions];
      setLines(nextLines);
      linesRef.current = nextLines;
      setProposal(undefined);
      void persistThread(nextLines, dialogue.current);
    } catch (err: any) {
      const msg =
        err instanceof ApiError && err.detail
          ? err.detail
          : err?.message && !String(err.message).startsWith("API Error")
            ? err.message
            : "Could not complete action. Check Apps before retrying.";
      const disconnected =
        (err instanceof ApiError && (err.status === 400 || err.status === 409)) ||
        /connect|apps|denied/i.test(msg);
      setProposal((cur) =>
        cur
          ? {
              ...cur,
              args: currentArgs,
              error: msg,
              disconnected_integration: disconnected,
            }
          : undefined
      );
    } finally {
      setBusy(false);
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
            onDecide={(choice, editedArgs) => void decide(choice, editedArgs)}
            onSelectSuggestion={(s) => void handleSelectSuggestion(s)}
          />
          <ChatComposer
            demo={demo}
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
            sourcesBlocked={!!sources.sendBlockedReason}
            hasSources={sources.documents.length > 0 && sources.enabled}
            capabilities={capabilities.actions}
            onOpenSourcePicker={() => setPickerOpen(true)}
            sourcesSlot={
              !demo ? (
                <ChatSources
                  documents={sources.documents}
                  enabled={sources.enabled}
                  locked={busy}
                  syncError={sources.syncError}
                  sendBlockedReason={sources.sendBlockedReason}
                  onToggleEnabled={() => sources.toggleEnabled()}
                  onRefresh={(doc) => sources.refreshDocument(doc)}
                  onRemove={(doc) => sources.removeDocument(doc)}
                  onRetrySync={() => sources.retrySync()}
                />
              ) : undefined
            }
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

      {!demo && (
        <DriveSourcePicker
          isOpen={pickerOpen}
          attachedDocuments={sources.documents}
          onClose={() => setPickerOpen(false)}
          onAdd={(files) => sources.addFiles(files)}
        />
      )}
    </div>
  );
}
