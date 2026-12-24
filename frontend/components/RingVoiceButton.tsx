"use client";

import { useEffect, useRef, useState } from "react";
import type Vapi from "@vapi-ai/web";
import { getRealUserId } from "@/lib/user";
import { createConversation } from "@/lib/api";

const assistantId = process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID;
const publicKey = process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY;

export function RingVoiceButton({ onReview }: { onReview: (message: string) => void }) {
  const client = useRef<Vapi | null>(null);
  const [phase, setPhase] = useState<"idle" | "starting" | "active" | "saving">("idle");
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const transcript = useRef("");
  useEffect(() => () => {
    const previous = client.current;
    client.current = null;
    previous?.stop();
  }, []);

  async function call() {
    if (!publicKey || !assistantId) return;
    setPhase("starting");
    setStatus("");
    try {
      const user = await getRealUserId();
      if (!user) {
        setStatus("Sign in before starting a call.");
        setPhase("idle");
        return;
      }
      const { default: VapiClient } = await import("@vapi-ai/web");
      const instance = new VapiClient(publicKey);
      client.current = instance;
      transcript.current = "";
      setText("");
      instance.on("call-start", () => setPhase("active"));
      instance.on("message", (event) => {
        if (event.type !== "transcript" || event.transcriptType !== "final") return;
        transcript.current += (event.role === "user" ? "You: " : "Ring: ") + event.transcript + "\n";
        setText(transcript.current);
      });
      instance.on("call-end", async () => {
        if (client.current !== instance) return;
        client.current = null;
        if (transcript.current.trim()) {
          setPhase("saving");
          try {
            const saved = await createConversation(user, transcript.current, ["vapi"]);
            setStatus(saved.ai_error_type ? "Saved with incomplete AI processing." : "Conversation saved.");
          } catch { setStatus("The transcript could not be saved."); }
        }
        setPhase("idle");
      });
      instance.on("error", () => {
        setStatus("Call interrupted. Check microphone access and Vapi settings.");
        setPhase("idle");
      });
      await instance.start(assistantId, { variableValues: {
        system_context: "Speak naturally in the user’s language. Ask one short question at a time for missing information. Gather details only. Ring will show a separate action review after the call. Never claim to have changed an app."
      }});
    } catch {
      setPhase("idle");
      setStatus("Couldn’t start Vapi. You can still use browser voice.");
    }
  }

  return <div className="space-y-3 py-4 text-sm">
    <p className="text-zinc-400">Calls use Vapi credits. Ring saves the transcript when the call ends.</p>
    <button className="rounded-full bg-ringaccent text-black px-4 py-2" disabled={phase === "starting" || phase === "saving"}
      onClick={() => phase === "active" ? client.current?.stop() : call()}>
      {{idle: "Start Vapi call", active: "End call", starting: "Connecting…", saving: "Saving…"}[phase]}
    </button>
    <p role="status">{status}</p>
    <p className="whitespace-pre-wrap break-words">{text}</p>
    {text && phase === "idle" && <button className="underline" onClick={() => onReview(text)}>Review a request from this call</button>}
  </div>;
}
