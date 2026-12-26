"use client";

import { useEffect, useRef, useState } from "react";
import type Vapi from "@vapi-ai/web";
import { Phone, PhoneOff, Settings2, Sparkles } from "lucide-react";
import { getRealUserId } from "@/lib/user";
import { ActionReview, ToolResultCard, type Proposal, type ToolResultPayload } from "./ToolCards";
import { turnHistory, callOptions, formatToolContext, parseToolEvent } from "@/lib/voice";
import { createConversation, getVoiceTools, postAuthenticated } from "@/lib/api";

const ENV_ASSISTANT_ID = process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID || "";
const ENV_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY || "";
const LS_PUBLIC_KEY = "ring_vapi_public_key";
const LS_ASSISTANT_ID = "ring_vapi_assistant_id";

type VapiLine = { role: "You" | "Ring"; text: string };

export function RingVoiceButton({ onReview }: { onReview: (message: string) => void }) {
  const client = useRef<Vapi | null>(null);
  const [phase, setPhase] = useState<"idle" | "starting" | "active" | "saving">("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [lines, setLines] = useState<VapiLine[]>([]);
  const [showConfig, setShowConfig] = useState(false);
  const [publicKey, setPublicKey] = useState(ENV_PUBLIC_KEY);
  const [assistantId, setAssistantId] = useState(ENV_ASSISTANT_ID);
  const transcript = useRef("");
  const userTurns = useRef<string[]>([]);
  const [proposal, setProposal] = useState<Proposal>();
  const [result, setResult] = useState<ToolResultPayload>();
  const [busy, setBusy] = useState(false);
  const reviewing = useRef(false);
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = thread.current;
    if (!el) return;
    const review = el.querySelector<HTMLElement>("[data-review]");
    el.scrollTop = review ? review.offsetTop : el.scrollHeight;
  }, [lines, proposal, result]);

  function notify(content: string, respond = true, role: "assistant" | "system" = "system") {
    try {
      client.current?.send({
        type: "add-message", message: { role, content },
        triggerResponseEnabled: respond,
      });
    } catch {
      setError("The call ended. Check the action status here.");
    }
  }

  async function decide(choice: "confirm" | "cancel") {
    if (!proposal || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await postAuthenticated("/api/assistant/" + proposal.pending + "/" + choice, {});
      const action = proposal.action;
      if (choice === "cancel") {
        setStatus("Cancelled.");
        notify("The user cancelled the review. Do not retry.");
      } else {
        setStatus(action.replaceAll("_", " ") + " completed.");
        if (data.result != null && !data.result.saved) setResult({action, data: data.result});
        // Send status only. Provider data stays in the signed-in browser.
        notify("Ring confirmed " + action + " completed. Results are on the user's screen. Do not repeat the operation.");
        window.dispatchEvent(new CustomEvent("ring:action-completed", { detail: { action } }));
      }
    } catch (e: any) {
      setError(e?.message || "Check the connected app before retrying.");
      notify("Ring could not confirm the result. Ask the user to check My Apps. Do not retry.");
    } finally {
      reviewing.current = false;
      setProposal(undefined);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!ENV_PUBLIC_KEY) {
      const savedKey = localStorage.getItem(LS_PUBLIC_KEY);
      if (savedKey) setPublicKey(savedKey);
    }
    if (!ENV_ASSISTANT_ID) {
      const savedId = localStorage.getItem(LS_ASSISTANT_ID);
      if (savedId) setAssistantId(savedId);
    }
    return () => {
      const previous = client.current;
      client.current = null;
      previous?.stop();
    };
  }, []);

  const configured = Boolean(publicKey.trim() && assistantId.trim());

  function saveLocalConfig(e: React.FormEvent) {
    e.preventDefault();
    localStorage.setItem(LS_PUBLIC_KEY, publicKey.trim());
    localStorage.setItem(LS_ASSISTANT_ID, assistantId.trim());
    setPublicKey(publicKey.trim());
    setAssistantId(assistantId.trim());
    setShowConfig(false);
    setError("");
  }

  async function call() {
    if (!configured) {
      setShowConfig(true);
      return;
    }
    setPhase("starting");
    setStatus("");
    setError("");
    try {
      const user = await getRealUserId();
      if (!user) {
        setError("Sign in before starting a Vapi call.");
        setPhase("idle");
        return;
      }
      const { default: VapiClient } = await import("@vapi-ai/web");
      const fields = await getVoiceTools();
      const seen = new Set<string>();
      const instance = new VapiClient(publicKey.trim());
      userTurns.current = [];
      setResult(undefined);
      client.current = instance;
      transcript.current = "";
      setLines([]);

      instance.on("call-start", () => setPhase("active"));
      instance.on("message", async (event: any) => {
        if (client.current !== instance) return;
        if (event.type === "tool-calls") {
          const calls = parseToolEvent(event, fields, seen);
          if (!calls.length) return;
          if (reviewing.current || calls.length !== 1) {
            notify("Only one request can be reviewed at a time. Wait for the current review or ask for one action.");
            return;
          }
          reviewing.current = true;
          setError("");
          setStatus("Preparing review…");
          try {
            const prepared = await postAuthenticated("/api/assistant/tools/prepare", {
              ...calls[0], transcript: turnHistory(userTurns.current, 12000).join("\n"),
            });
            if (client.current !== instance) return;
            setStatus("");
            if (!prepared.pending) {
              reviewing.current = false;
              if (prepared.result !== undefined && prepared.result !== null && prepared.action) {
                setResult({ action: prepared.action, data: prepared.result });
                const ctx = formatToolContext(prepared.action, prepared.result);
                if (ctx) userTurns.current.push(ctx);
                notify(
                  `Ring loaded ${prepared.action}. ${ctx}. Summarize briefly for the caller without reading raw IDs.`, true, "assistant"
                );
              } else {
                notify("Ask this follow-up question: " + prepared.reply);
              }
              return;
            }
            setProposal(prepared);
            setResult(undefined);
            notify("Awaiting on-screen confirmation. Do not claim completion.", false);
          } catch {
            reviewing.current = false;
            setStatus("");
            setError("Couldn’t prepare the request. Check the details and try again.");
            notify("The action could not be prepared. Ask for missing details.");
          }
          return;
        }
        if (event.type !== "transcript" || event.transcriptType !== "final") return;
        const role: "You" | "Ring" = event.role === "user" ? "You" : "Ring";
        if (role === "You") userTurns.current.push(event.transcript);
        transcript.current += `${role}: ${event.transcript}\n`;
        setLines((prev) => [...prev, { role, text: event.transcript }]);
      });
      instance.on("call-end", async () => {
        if (client.current !== instance) return;
        client.current = null;
        reviewing.current = false;
        if (transcript.current.trim()) {
          setPhase("saving");
          try {
            const saved = await createConversation(user, transcript.current, ["vapi"]);
            window.dispatchEvent(new CustomEvent("ring:conversations-updated"));
            setStatus(saved.ai_error_type ? "Saved with partial AI processing." : "Call saved to Chats.");
          } catch {
            setError("The call transcript could not be saved.");
          }
        }
        setPhase("idle");
      });
      instance.on("error", (err: any) => {
        const msg = err?.message || err?.error?.message || "Call interrupted. Check microphone access and Vapi keys.";
        setError(String(msg));
        setPhase("idle");
      });

      const options = callOptions(fields, Intl.DateTimeFormat().resolvedOptions().timeZone);
      await instance.start(assistantId.trim(), {
        ...options,
        clientMessages: options.clientMessages as unknown as "tool-calls",
      });
    } catch (err: any) {
      setPhase("idle");
      setError(err?.message || "Could not start Vapi call. Verify your Public Key and Assistant ID.");
    }
  }

  return (
    <div className="flex flex-col min-h-0 flex-1 gap-3 rounded-2xl border border-ringborder/60 bg-ringcard/90 p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {phase === "active" && <span className="h-2 w-2 rounded-full bg-ringaccent" />}
            <h2 className="text-base font-semibold text-white">Vapi call</h2>
          </div>
          <p className="text-xs text-zinc-400">
            Live call via Vapi. Calls save automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
        >
          <Settings2 className="h-3.5 w-3.5" />
          {configured ? "Vapi keys" : "Configure Vapi"}
        </button>
      </div>

      {(!configured || showConfig) && (
        <form onSubmit={saveLocalConfig} className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
          <p className="text-xs text-zinc-400">
            Saved in this browser. Use your public key only.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={publicKey}
              onChange={(e) => setPublicKey(e.target.value)}
              aria-label="Vapi public key" placeholder="Vapi public key"
              className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
            />
            <input
              type="text"
              value={assistantId}
              onChange={(e) => setAssistantId(e.target.value)}
              aria-label="Vapi assistant ID" placeholder="Vapi assistant ID"
              className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              className="rounded-lg bg-ringaccent px-4 py-1.5 text-xs font-semibold text-black hover:opacity-90"
            >
              Save keys
            </button>
            {showConfig && (
              <button type="button" onClick={() => setShowConfig(false)} className="text-xs text-zinc-400 hover:text-white">
                Close
              </button>
            )}
          </div>
        </form>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      {status && (
        <div className="rounded-xl border border-ringaccent/30 bg-ringaccent/10 px-4 py-2.5 text-xs text-ringaccent">
          {status}
        </div>
      )}

      <div ref={thread} role="log" aria-label="Vapi conversation" className="ring-thread relative min-h-0 flex-1 overflow-y-auto pr-3 space-y-3">
        {lines.length === 0 && !proposal && !result ? (
          <p className="text-sm text-zinc-400">
            {phase === "active"
              ? "Call connected — speak naturally..."
              : "Your transcript will appear here."}
          </p>
        ) : (
          lines.map((line, i) => (
            <div key={i} className={`flex flex-col ${line.role === "You" ? "items-end" : "items-start"}`}>
              <span className="mb-1 text-xs font-medium text-zinc-400">{line.role}</span>
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words ${
                  line.role === "You"
                    ? "bg-ringaccent/15 text-zinc-100 border border-ringaccent/30"
                    : "bg-zinc-900 text-zinc-200 border border-zinc-800"
                }`}
              >
                {line.text}
              </div>
            </div>
          ))
        )}
        {proposal && (
          <div data-review>
            <ActionReview proposal={proposal} busy={busy} decide={decide} />
          </div>
        )}
        {result && (
          <div data-review>
            <ToolResultCard
              {...result}
              disabled={busy || !!proposal || (phase !== "active" && phase !== "idle")}
              onFollowUp={(prompt, label) => {
                if (phase === "active" && client.current) {
                  userTurns.current.push(prompt);
                  transcript.current += `You: ${prompt}\n`;
                  setLines((prev) => [...prev, { role: "You", text: label }]);
                  try {
                    client.current.send({
                      type: "add-message",
                      message: { role: "user", content: prompt },
                      triggerResponseEnabled: true,
                    });
                  } catch {
                    setError("Could not send follow-up to the active call.");
                  }
                } else {
                  onReview("You: " + prompt);
                }
              }}
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={phase === "starting" || phase === "saving" || !configured || (phase === "idle" && !!proposal)}
          onClick={() => (phase === "active" ? client.current?.stop() : call())}
          className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-colors duration-150 disabled:opacity-50 ${
            phase === "active"
              ? "bg-red-500 text-white hover:bg-red-400"
              : "bg-ringaccent text-black hover:opacity-90"
          }`}
        >
          {phase === "active" ? <PhoneOff className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
          {{ idle: "Start Vapi call", active: "End call", starting: "Connecting…", saving: "Saving…" }[phase]}
        </button>

        {!proposal && transcript.current.trim() && phase === "idle" && (
          <button
            type="button"
            onClick={() => onReview(transcript.current)}
            className="inline-flex items-center gap-1.5 rounded-full border border-ringaccent/40 px-4 py-2 text-xs font-medium text-ringaccent hover:bg-ringaccent/10 transition-colors"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Review action from call
          </button>
        )}
      </div>
    </div>
  );
}
