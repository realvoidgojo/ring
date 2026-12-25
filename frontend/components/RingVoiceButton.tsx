"use client";

import { useEffect, useRef, useState } from "react";
import type Vapi from "@vapi-ai/web";
import { Phone, PhoneOff, Settings2, Sparkles } from "lucide-react";
import { getRealUserId } from "@/lib/user";
import { createConversation } from "@/lib/api";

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
      const instance = new VapiClient(publicKey.trim());
      client.current = instance;
      transcript.current = "";
      setLines([]);

      instance.on("call-start", () => setPhase("active"));
      instance.on("message", (event: any) => {
        if (event.type !== "transcript" || event.transcriptType !== "final") return;
        const role: "You" | "Ring" = event.role === "user" ? "You" : "Ring";
        transcript.current += `${role}: ${event.transcript}\n`;
        setLines((prev) => [...prev, { role, text: event.transcript }]);
      });
      instance.on("call-end", async () => {
        if (client.current !== instance) return;
        client.current = null;
        if (transcript.current.trim()) {
          setPhase("saving");
          try {
            const saved = await createConversation(user, transcript.current, ["vapi"]);
            setStatus(saved.ai_error_type ? "Saved with partial AI processing." : "Call saved to Conversations.");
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

      await instance.start(assistantId.trim(), {
        variableValues: {
          system_context:
            "Speak naturally in the user's language. Ask one short question at a time for missing information. Gather details only. Ring will show a separate action review after the call. Never claim to have changed an app.",
        },
      });
    } catch (err: any) {
      setPhase("idle");
      setError(err?.message || "Could not start Vapi call. Verify your Public Key and Assistant ID.");
    }
  }

  return (
    <div className="rounded-2xl border border-ringborder/60 bg-ringcard/90 p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${phase === "active" ? "bg-ringaccent animate-pulse" : "bg-zinc-600"}`} />
            <h2 className="text-lg font-semibold text-white">Vapi Live Voice Call</h2>
          </div>
          <p className="text-xs text-zinc-400">
            Real-time conversational voice via Vapi (uses Vapi credits). Transcripts save automatically when the call ends.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition-colors"
        >
          <Settings2 className="h-3.5 w-3.5" />
          {configured ? "Vapi keys" : "Configure Vapi"}
        </button>
      </div>

      {(!configured || showConfig) && (
        <form onSubmit={saveLocalConfig} className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
          <p className="text-xs text-zinc-400">
            Enter your Vapi browser Public Key and Assistant ID (saved in this browser, or set{" "}
            <code className="text-zinc-300">NEXT_PUBLIC_VAPI_PUBLIC_KEY</code> and{" "}
            <code className="text-zinc-300">NEXT_PUBLIC_VAPI_ASSISTANT_ID</code> in Vercel).
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={publicKey}
              onChange={(e) => setPublicKey(e.target.value)}
              placeholder="Vapi Public Key"
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
            />
            <input
              type="text"
              value={assistantId}
              onChange={(e) => setAssistantId(e.target.value)}
              placeholder="Vapi Assistant ID"
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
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

      <div className="min-h-36 max-h-72 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 space-y-3">
        {lines.length === 0 ? (
          <p className="text-sm text-zinc-500">
            {phase === "active"
              ? "Call connected — speak naturally..."
              : "Start a call to speak with Ring using Vapi's low-latency voice pipeline."}
          </p>
        ) : (
          lines.map((line, i) => (
            <div key={i} className={`flex flex-col ${line.role === "You" ? "items-end" : "items-start"}`}>
              <span className="mb-1 text-[11px] font-medium text-zinc-500">{line.role}</span>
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
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={phase === "starting" || phase === "saving" || !configured}
          onClick={() => (phase === "active" ? client.current?.stop() : call())}
          className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-all disabled:opacity-50 ${
            phase === "active"
              ? "bg-red-500 text-white hover:bg-red-400"
              : "bg-ringaccent text-black hover:opacity-90"
          }`}
        >
          {phase === "active" ? <PhoneOff className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
          {{ idle: "Start Vapi call", active: "End call", starting: "Connecting…", saving: "Saving…" }[phase]}
        </button>

        {transcript.current.trim() && phase === "idle" && (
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
