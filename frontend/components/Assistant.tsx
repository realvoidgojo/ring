"use client";

import { useEffect, useRef, useState } from "react";
import { RingVoiceButton } from "./RingVoiceButton";
import { Mic, Square } from "lucide-react";
import { postAuthenticated } from "@/lib/api";

type Proposal = { pending: string; action: string; args: Record<string,string> };
type Line = { who: string; text: string };

export function Assistant({ tag = "chat", demo = false }: { tag?: string; demo?: boolean }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState(false);
  const [saved, setSaved] = useState(0);
  const [demoDraft, setDemoDraft] = useState("");
  const active = useRef(false);
  const mic = useRef<any>(undefined);
  const dialogue = useRef<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const add = (who: string, text: string) => setLines(prev => [...prev, { who, text }]);

  function stop() {
    active.current = false;
    mic.current?.abort();
    window.speechSynthesis?.cancel();
    setPhase("");
  }

  useEffect(() => {
    setAvailable(Boolean(((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) && window.speechSynthesis));
    return () => { active.current = false; mic.current?.abort(); window.speechSynthesis?.cancel(); };
  }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "nearest" }); }, [lines]);

  function listen() {
    if (!active.current) return;
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const input = new Recognition();
    mic.current = input;
    input.lang = navigator.language;
    let heard = false;
    input.onresult = (event: any) => {
      if (!active.current || mic.current !== input || heard) return;
      heard = true;
      void send(event.results[0][0].transcript);
    };
    input.onend = () => {
      if (!heard && active.current && mic.current === input) {
        stop();
        add("Ring", "I didn’t hear you. Try again or type a message.");
      }
    };
    input.onerror = () => {
      if (active.current && mic.current === input) {
        stop();
        add("Ring", "Voice input stopped. Check microphone access or type a message.");
      }
    };
    setPhase("Listening…");
    try { input.start(); } catch { input.onerror(); }
  }

  function speak(reply: string, pause: boolean) {
    if (!active.current) return;
    setPhase("Speaking…");
    const speech = new SpeechSynthesisUtterance(reply);
    speech.lang = navigator.language;
    speech.onend = () => { if (active.current) pause ? stop() : listen(); };
    speech.onerror = () => { if (active.current) stop(); };
    window.speechSynthesis.speak(speech);
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message) return;
    setBusy(true);
    setDraft("");
    add("You", message);
    if (active.current) setPhase("Thinking…");
    try {
      if (demo) {
        const step = dialogue.current.length;
        const reply = step === 0 ? "Who should I address the draft to?" :
          step === 2 ? "What would you like the message to say?" : "Here’s your draft. Shall I save it in this demo?";
        if (step >= 4) setProposal({ pending: "demo", action: "Save sample draft",
          args: { to: dialogue.current[2], subject: dialogue.current[0], body: message } });
        dialogue.current.push(message, reply);
        add("Ring", reply);
        speak(reply, step >= 4);
        return;
      }
      const data = await postAuthenticated("/api/assistant/turn", {
        message, history: dialogue.current.slice(-10), zone: Intl.DateTimeFormat().resolvedOptions().timeZone
      });
      dialogue.current.push("You: " + message, "Ring: " + data.reply);
      add("Ring", data.reply);
      if (data.pending) setProposal(data);
      speak(data.reply, !!data.pending);
    } catch {
      stop();
      add("Ring", "I couldn’t reach the assistant. Check your connection and Groq configuration.");
    } finally { setBusy(false); }
  }

  async function decide(choice: "confirm" | "cancel") {
    if (!proposal) return;
    stop();
    setBusy(true);
    try {
      if (demo) {
        if (choice === "confirm") setDemoDraft("To: " + proposal.args.to + "\nSubject: " + proposal.args.subject + "\n\n" + proposal.args.body);
        dialogue.current = [];
        add("Ring", choice === "confirm" ? "Sample draft saved in this tab." : "Cancelled.");
        add("Ring", "To try again, enter a new subject.");
        return;
      }
      const data = await postAuthenticated("/api/assistant/" + proposal.pending + "/" + choice, {});
      add("Ring", choice === "cancel" ? "Cancelled." : "Completed.");
      if (data.result) add(proposal.action === "memory_search" ? "Memory" : proposal.action.startsWith("notion_") ? "Notion" : "Google", JSON.stringify(data.result, null, 2));
    } catch {
      add("Ring", "Couldn’t confirm the result. Check the connected app before retrying.");
    } finally { setBusy(false); setProposal(undefined); }
  }

  async function save() {
    setBusy(true);
    try {
      const data = await postAuthenticated("/api/conversations", {
        transcript: dialogue.current.slice(saved).join("\n"), tags: [tag],
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      });
      setSaved(dialogue.current.length);
      add("Ring", data.ai_error_type ? "Saved. Some AI processing was unavailable." : "Conversation saved.");
    } catch { add("Ring", "I couldn’t verify the save. Check Conversations before retrying."); }
    finally { setBusy(false); }
  }

  return <section className="mx-auto w-full max-w-2xl space-y-5 p-4 text-left text-zinc-100">
    <h1 className="text-2xl font-semibold">Talk to Ring</h1>
    <div role="log" className="min-h-36 max-h-[45vh] overflow-y-auto space-y-4">
      {demo && !lines.length && <p className="text-zinc-300">Let’s draft an email. What’s the subject?</p>}
      {!demo && !lines.length && <p className="text-zinc-400">What would you like to do?</p>}
      {lines.map((line, i) => <div key={i} className="break-words whitespace-pre-wrap">
        <span className="block text-sm text-zinc-400">{line.who}</span>{line.text}
      </div>)}
      <div ref={bottom} />
    </div>
    {demoDraft && <div className="rounded-xl border border-zinc-700 p-4 whitespace-pre-wrap break-words">
      <h2 className="mb-2 text-ringaccent">Sample draft</h2>{demoDraft}
    </div>}
    {proposal ? <div className="rounded-xl border border-zinc-700 p-4 space-y-3">
      <h2 className="font-medium capitalize">{proposal.action.replaceAll("_", " ")}</h2>
      {Object.entries(proposal.args).map(([key,value]) => <div key={key} className="break-words whitespace-pre-wrap">
        <span className="text-zinc-400 capitalize block">{key}</span>{value}
      </div>)}
      {proposal.action === "draft_delete" && <p className="text-amber-300">This permanently deletes the draft.</p>}
      <button disabled={busy} className="rounded-lg bg-ringaccent text-black px-4 py-2" onClick={() => decide("confirm")}>Confirm</button>
      <button disabled={busy} className="px-4 py-2" onClick={() => decide("cancel")}>Cancel</button>
    </div> : <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void send(draft); }}>
      <input disabled={busy || !!phase} maxLength={4000} className="min-w-0 flex-1 rounded-xl bg-zinc-900 border border-zinc-700 p-3" aria-label="Message" placeholder="Message Ring" value={draft} onChange={e => setDraft(e.target.value)} />
      <button className="rounded-xl bg-ringaccent text-black px-4 disabled:opacity-60" disabled={busy || !!phase || !draft.trim()}>Send</button>
    </form>}
    <div className="flex flex-wrap gap-4 items-center text-sm">
      {available && (!proposal || phase) && <button disabled={!phase && busy} className="flex items-center gap-2 border border-zinc-600 rounded-full px-4 py-2" onClick={() => {
        if (phase) stop(); else { active.current = true; listen(); }
      }}>{phase ? <><Square size={16}/>Stop</> : <><Mic size={16}/>Start voice</>}</button>}
      <span role="status" className="text-zinc-300">{phase || (busy ? "Working…" : "")}</span>
      {!demo && !phase && !proposal && dialogue.current.length > saved && <button disabled={busy} onClick={save} className="underline underline-offset-4">Save conversation</button>}
    </div>
    {!lines.length && <p className="text-sm text-zinc-400">{available ? "Voice uses your browser’s speech service and listens again after each reply." : "Voice input isn’t available in this browser."}</p>}
    {!demo && !phase && !proposal && process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY && process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID &&
      <details>
        <summary className="cursor-pointer text-zinc-300">Vapi call (uses credits)</summary>
        <RingVoiceButton onReview={text => {
          setDraft(text.split("\n").filter(line => line.startsWith("You: ")).join("\n").slice(-4000));
          bottom.current?.scrollIntoView({ block: "center" });
        }} />
      </details>}
  </section>;
}
