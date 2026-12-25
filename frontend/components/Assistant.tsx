"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Brain,
  Calendar as CalendarIcon,
  ExternalLink,
  FileText,
  Mail,
  Mic,
  Phone,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { RingVoiceButton } from "./RingVoiceButton";
import { postAuthenticated, transcribeAudio } from "@/lib/api";

type Proposal = { pending: string; action: string; args: Record<string, string> };
type ToolResultPayload = { action: string; data: any };
type Line = { who: string; text?: string; result?: ToolResultPayload };

const DESTRUCTIVE_ACTIONS = new Set([
  "mail_send",
  "mail_trash",
  "draft_delete",
  "drive_trash",
  "calendar_delete",
  "notion_archive",
]);

const QUICK_PROMPTS = [
  "List my recent emails",
  "What is on my calendar?",
  "Search my memories",
];

function headerVal(headers: Array<{ name: string; value: string }> | undefined, key: string): string {
  return headers?.find((h) => h.name.toLowerCase() === key.toLowerCase())?.value || "";
}

function formatEventTime(slot: { dateTime?: string; date?: string } | undefined): string {
  if (!slot) return "";
  const raw = slot.dateTime || slot.date;
  if (!raw) return "";
  if (!slot.dateTime) return raw;
  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? raw
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function ToolResultCard({
  action,
  data,
  onFollowUp,
  disabled,
}: {
  action: string;
  data: any;
  onFollowUp: (prompt: string) => void;
  disabled: boolean;
}) {
  const [showRaw, setShowRaw] = useState(false);

  const renderBody = () => {
    if ((action === "mail_list" || action === "mail_search") && Array.isArray(data)) {
      if (data.length === 0) return <p className="text-xs text-zinc-400">No matching emails found.</p>;
      return (
        <div className="space-y-2.5">
          {data.map((m: any) => {
            const headers = m?.payload?.headers;
            const subject = headerVal(headers, "Subject") || "(No subject)";
            const from = headerVal(headers, "From");
            const date = headerVal(headers, "Date");
            return (
              <div
                key={m.id}
                className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail className="h-4 w-4 text-ringaccent shrink-0" />
                    <span className="font-medium text-sm text-white truncate">{subject}</span>
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onFollowUp(`Read email ${m.id}`)}
                    className="shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent transition-colors disabled:opacity-50"
                  >
                    Read
                  </button>
                </div>
                {from && <p className="text-xs text-zinc-400 truncate">{from}</p>}
                {m.snippet && <p className="text-xs text-zinc-300 line-clamp-2">{m.snippet}</p>}
                {date && <p className="text-[11px] text-zinc-500">{date}</p>}
              </div>
            );
          })}
        </div>
      );
    }

    if (action === "mail_read" || action === "draft_read") {
      const subject = headerVal(data?.headers, "Subject") || "(No subject)";
      const from = headerVal(data?.headers, "From");
      const to = headerVal(data?.headers, "To");
      return (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-ringaccent shrink-0" />
            <h3 className="font-semibold text-sm text-white">{subject}</h3>
          </div>
          {from && <p className="text-xs text-zinc-400">From: {from}</p>}
          {to && <p className="text-xs text-zinc-400">To: {to}</p>}
          <div className="border-t border-zinc-800 pt-2.5 text-sm text-zinc-200 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
            {data?.text || "(Empty message)"}
          </div>
        </div>
      );
    }

    if (action === "draft_list") {
      const drafts = data?.drafts || [];
      if (drafts.length === 0) return <p className="text-xs text-zinc-400">No drafts found.</p>;
      return (
        <div className="space-y-2">
          {drafts.map((d: any) => (
            <div
              key={d.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Mail className="h-4 w-4 text-ringaccent shrink-0" />
                <span className="text-xs text-zinc-300 truncate">Draft ID: {d.id}</span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onFollowUp(`Read draft ${d.id}`)}
                className="rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent"
              >
                Read
              </button>
            </div>
          ))}
        </div>
      );
    }

    if (action === "calendar_list") {
      const items = data?.items || [];
      if (items.length === 0) return <p className="text-xs text-zinc-400">No upcoming events.</p>;
      return (
        <div className="space-y-2.5">
          {items.map((ev: any) => (
            <div
              key={ev.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-ringaccent shrink-0" />
                  <span className="font-medium text-sm text-white truncate">
                    {ev.summary || "Untitled event"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {formatEventTime(ev.start)}
                  {ev.end ? ` — ${formatEventTime(ev.end)}` : ""}
                </p>
              </div>
              {ev.htmlLink && (
                <a
                  href={ev.htmlLink}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-ringaccent hover:text-ringaccent"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ))}
        </div>
      );
    }

    if (action === "drive_search") {
      const files = data?.files || [];
      if (files.length === 0) return <p className="text-xs text-zinc-400">No Drive files found.</p>;
      return (
        <div className="space-y-2">
          {files.map((f: any) => (
            <div
              key={f.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-ringaccent shrink-0" />
                  <span className="font-medium text-sm text-white truncate">{f.name}</span>
                </div>
                <p className="text-[11px] text-zinc-500 truncate">{f.mimeType}</p>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onFollowUp(`Read Drive file ${f.id}`)}
                className="shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent"
              >
                Read
              </button>
            </div>
          ))}
        </div>
      );
    }

    if (action === "drive_read") {
      return (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-2">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-ringaccent shrink-0" />
            <h3 className="font-semibold text-sm text-white">{data?.name || "Drive file"}</h3>
          </div>
          <div className="border-t border-zinc-800 pt-2.5 text-sm text-zinc-200 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
            {data?.text || "(Binary or non-text file)"}
          </div>
        </div>
      );
    }

    if (action === "notion_search" && Array.isArray(data)) {
      if (data.length === 0) return <p className="text-xs text-zinc-400">No Notion pages found.</p>;
      return (
        <div className="space-y-2">
          {data.map((p: any) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-4 w-4 text-ringaccent shrink-0" />
                <span className="font-medium text-sm text-white truncate">{p.title || "Untitled"}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {p.url && (
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-ringaccent"
                  >
                    Open <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onFollowUp(`Read Notion page ${p.id}`)}
                  className="rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent"
                >
                  Read
                </button>
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (action === "notion_read" && typeof data === "string") {
      return (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 text-sm text-zinc-200 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
          {data || "(Empty Notion page)"}
        </div>
      );
    }

    if (action === "memory_search" && Array.isArray(data)) {
      if (data.length === 0) return <p className="text-xs text-zinc-400">No matching memories found.</p>;
      return (
        <div className="space-y-2.5">
          {data.map((m: any, idx: number) => (
            <div
              key={idx}
              className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs text-ringaccent font-medium">
                  <Brain className="h-3.5 w-3.5" />
                  Memory
                </div>
                {typeof m.score === "number" && (
                  <span className="rounded-full bg-ringaccent/10 px-2 py-0.5 text-[11px] text-ringaccent">
                    {Math.round(m.score * 100)}% match
                  </span>
                )}
              </div>
              <p className="text-sm text-zinc-200 whitespace-pre-wrap break-words">{m.text}</p>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 text-xs text-zinc-300 space-y-1">
        {data && typeof data === "object" ? (
          Object.entries(data).map(([k, v]) => (
            <div key={k} className="flex gap-2 break-all">
              <span className="font-medium text-zinc-400">{k}:</span>
              <span>{typeof v === "string" ? v : JSON.stringify(v)}</span>
            </div>
          ))
        ) : (
          <span>{String(data)}</span>
        )}
      </div>
    );
  };

  return (
    <div className="w-full space-y-1.5">
      {renderBody()}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className="text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors"
        >
          {showRaw ? "Hide raw data" : "Raw data"}
        </button>
      </div>
      {showRaw && (
        <pre className="w-full overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
          {JSON.stringify(data, null, 2)}
        </pre>
      )}
    </div>
  );
}

export function Assistant({ tag = "chat", demo = false }: { tag?: string; demo?: boolean }) {
  const [mode, setMode] = useState<"chat" | "vapi">("chat");
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [liveDictation, setLiveDictation] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [recorderAvailable, setRecorderAvailable] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [saved, setSaved] = useState(0);
  const [demoDraft, setDemoDraft] = useState("");

  const active = useRef(false);
  const voiceSession = useRef(0);
  const muted = useRef(false);
  const mic = useRef<any>(undefined);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const mediaStream = useRef<MediaStream | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const meterTimer = useRef<number | undefined>(undefined);
  const secondsTimer = useRef<number | undefined>(undefined);
  const peakAudio = useRef(0);
  const audioChunks = useRef<Blob[]>([]);
  const preferWhisper = useRef(false);
  const dialogue = useRef<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);

  const add = (who: string, text?: string, result?: ToolResultPayload) =>
    setLines((prev) => [...prev, { who, text, result }]);

  const stopAudioStreams = useCallback(() => {
    if (meterTimer.current) window.clearInterval(meterTimer.current);
    if (secondsTimer.current) window.clearInterval(secondsTimer.current);
    meterTimer.current = undefined;
    secondsTimer.current = undefined;
    setMicLevel(0);
    setRecordSeconds(0);
    audioCtx.current?.close().catch(() => {});
    audioCtx.current = null;
    mediaStream.current?.getTracks().forEach((t) => t.stop());
    mediaStream.current = null;
    mediaRecorder.current = null;
    audioChunks.current = [];
  }, []);

  const stop = useCallback(() => {
    active.current = false;
    voiceSession.current++;
    mic.current?.abort();
    if (mediaRecorder.current && mediaRecorder.current.state !== "inactive") {
      mediaRecorder.current.onstop = null;
      mediaRecorder.current.stop();
    }
    stopAudioStreams();
    window.speechSynthesis?.cancel();
    setLiveDictation("");
    setPhase("");
  }, [stopAudioStreams]);

  useEffect(() => {
    const hasRecognition = Boolean(
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    );
    const hasMediaRecorder = Boolean(
      typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof MediaRecorder !== "undefined"
    );
    setSpeechAvailable(hasRecognition);
    setRecorderAvailable(hasMediaRecorder);

    if (typeof navigator !== "undefined" && (navigator as any).brave) {
      preferWhisper.current = true;
    }

    return stop;
  }, [stop]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [lines, proposal]);

  async function startWhisperRecording() {
    const session = voiceSession.current;
    setPhase("Opening microphone…");
    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") {
      setNotice("Microphone recording is not supported in this browser.");
      stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current || session !== voiceSession.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      mediaStream.current = stream;
      peakAudio.current = 0;

      try {
        const ctx = new AudioContext();
        audioCtx.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        meterTimer.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          if (rms > peakAudio.current) peakAudio.current = rms;
          setMicLevel(Math.min(100, Math.round(rms * 400)));
        }, 100);
      } catch {
        peakAudio.current = 1;
      }

      setRecordSeconds(0);
      secondsTimer.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
        if (performance.now() - startedAt >= 60000) {
          stop();
          setNotice("Recording stopped after 60 seconds. Nothing was sent.");
        }
      }, 1000);

      const startedAt = performance.now();
      const recorder = new MediaRecorder(stream);
      mediaRecorder.current = recorder;
      audioChunks.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunks.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (session !== voiceSession.current) return;
        const chunks = audioChunks.current;
        const heardAudio = peakAudio.current >= 0.012;
        stopAudioStreams();
        if (!active.current || chunks.length === 0) {
          setPhase("");
          return;
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (!heardAudio || blob.size < 1200) {
          setNotice("No speech detected. Speak clearly into your mic and click Stop & send.");
          setPhase("");
          active.current = false;
          return;
        }

        setPhase("Transcribing…");
        setNotice("");
        try {
          const lang = (navigator.language || "en").split("-")[0] || "en";
          const res = await transcribeAudio(blob, lang);
          if (session !== voiceSession.current) return;
          const text = (res.text || "").trim();
          if (!text) {
            setNotice("Didn't catch any speech. Try speaking closer to the mic or type below.");
            setPhase("");
            active.current = false;
            return;
          }
          setLiveDictation(text);
          await send(text);
          setLiveDictation("");
        } catch {
          if (session !== voiceSession.current) return;
          setNotice("Voice transcription failed. Check microphone permissions or type below.");
          setPhase("");
          active.current = false;
        }
      };

      setNotice("");
      setLiveDictation("");
      setPhase("Recording…");
      recorder.start();
    } catch {
      if (session !== voiceSession.current) return;
      stopAudioStreams();
      active.current = false;
      setPhase("");
      setNotice("Microphone permission denied. Allow microphone access or type a message.");
    }
  }

  function finishWhisperRecording() {
    if (mediaRecorder.current && mediaRecorder.current.state === "recording") {
      mediaRecorder.current.stop();
    } else {
      stop();
    }
  }

  function listen() {
    if (!active.current) return;
    if (!demo && (preferWhisper.current || !speechAvailable)) {
      void startWhisperRecording();
      return;
    }

    const Recognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Recognition) {
      if (!demo && recorderAvailable) {
        void startWhisperRecording();
      } else {
        stop();
        setNotice("Voice input isn't supported in this browser. Type your message below.");
      }
      return;
    }

    const input = new Recognition();
    mic.current = input;
    input.lang = navigator.language;
    input.interimResults = true;
    let heard = false;

    input.onresult = (event: any) => {
      if (!active.current || mic.current !== input || heard) return;
      let text = "";
      let isFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
        if (event.results[i].isFinal) isFinal = true;
      }
      setLiveDictation(text);
      if (isFinal && text.trim()) {
        heard = true;
        setLiveDictation("");
        void send(text);
      }
    };

    input.onend = () => {
      if (!heard && active.current && mic.current === input) {
        stop();
        setNotice("No speech detected. Click Start voice to try again.");
      }
    };

    input.onerror = (event: any) => {
      if (active.current && mic.current === input) {
        const errCode = event?.error;
        if (!demo && recorderAvailable && (errCode === "network" || errCode === "service-not-allowed")) {
          preferWhisper.current = true;
          mic.current = undefined;
          setLiveDictation("");
          void startWhisperRecording();
          return;
        }
        stop();
        setNotice(
          errCode === "not-allowed"
            ? "Microphone permission denied. Allow mic access or type below."
            : "Browser voice stopped. Try again or type a message."
        );
      }
    };

    setNotice("");
    setLiveDictation("");
    setPhase("Listening…");
    try {
      input.start();
    } catch {
      if (!demo && recorderAvailable) {
        preferWhisper.current = true;
        void startWhisperRecording();
      } else {
        stop();
        setNotice("Could not start microphone.");
      }
    }
  }

  function speak(reply: string, pause: boolean) {
    if (!active.current) return;
    const session = voiceSession.current;
    if (muted.current || !window.speechSynthesis) {
      if (pause) {
        active.current = false;
        setPhase("");
      } else {
        listen();
      }
      return;
    }
    setPhase("Speaking…");
    const speech = new SpeechSynthesisUtterance(reply);
    speech.lang = navigator.language;
    speech.onend = () => {
      if (!active.current || session !== voiceSession.current) return;
      if (pause) {
        active.current = false;
        setPhase("");
      } else {
        listen();
      }
    };
    speech.onerror = () => {
      if (active.current && session === voiceSession.current) stop();
    };
    window.speechSynthesis.speak(speech);
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message) return;
    setBusy(true);
    setDraft("");
    setNotice("");
    add("You", message);
    if (active.current) setPhase("Thinking…");

    try {
      if (demo) {
        const step = dialogue.current.length;
        const reply =
          step === 0
            ? "Who should I address the draft to?"
            : step === 2
              ? "What would you like the message to say?"
              : "Here’s your draft. Shall I save it in this demo?";
        if (step >= 4) {
          setProposal({
            pending: "demo",
            action: "Save sample draft",
            args: { to: dialogue.current[2], subject: dialogue.current[0], body: message },
          });
        }
        dialogue.current.push(message, reply);
        add("Ring", reply);
        speak(reply, step >= 4);
        return;
      }

      const data = await postAuthenticated("/api/assistant/turn", {
        message,
        history: dialogue.current.slice(-10),
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      dialogue.current.push("You: " + message, "Ring: " + data.reply);
      add("Ring", data.reply);
      if (data.pending) setProposal(data);
      speak(data.reply, !!data.pending);
    } catch (err: any) {
      stop();
      setNotice(err?.message || "Couldn't reach Ring AI. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function decide(choice: "confirm" | "cancel") {
    if (!proposal) return;
    const executedAction = proposal.action;
    stop();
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
        add("Ring", choice === "confirm" ? "Sample draft saved in this tab." : "Cancelled.");
        add("Ring", "To try again, enter a new subject.");
        return;
      }

      const data = await postAuthenticated(`/api/assistant/${proposal.pending}/${choice}`, {});
      add("Ring", choice === "cancel" ? "Cancelled." : "Completed.");
      if (data.result !== undefined && data.result !== null) {
        const source =
          executedAction === "memory_search"
            ? "Memory"
            : executedAction.startsWith("notion_")
              ? "Notion"
              : "Google";
        add(source, undefined, { action: executedAction, data: data.result });
      }
    } catch (err: any) {
      setNotice(err?.message || "Couldn't confirm the action. Check My Apps before retrying.");
    } finally {
      setBusy(false);
      setProposal(undefined);
    }
  }

  async function save() {
    setBusy(true);
    setNotice("");
    try {
      const data = await postAuthenticated("/api/conversations", {
        transcript: dialogue.current.slice(saved).join("\n"),
        tags: [tag],
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setSaved(dialogue.current.length);
      add(
        "Ring",
        data.ai_error_type
          ? "Saved conversation. Some AI extraction was unavailable."
          : "Conversation saved to your timeline & memory."
      );
    } catch {
      setNotice("Couldn't save the conversation. Check Conversations before retrying.");
    } finally {
      setBusy(false);
    }
  }

  const canVoice = demo ? speechAvailable : speechAvailable || recorderAvailable;
  const isRecordingWhisper = phase.startsWith("Recording");

  return (
    <section className="mx-auto w-full max-w-3xl space-y-5 p-4 md:p-8 text-left text-zinc-100 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">Talk to Ring</h1>
          <p className="text-sm text-zinc-400">
            {demo
              ? "Interactive email draft walkthrough — runs locally in your browser."
              : "Ask questions, search memories, or review Calendar, Drive, Gmail, and Notion actions."}
          </p>
        </div>

        {!demo && (
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => setMode("chat")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                mode === "chat" ? "bg-ringaccent text-black" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Mic className="h-3.5 w-3.5" />
              Chat & Voice
            </button>
            <button
              type="button"
              onClick={() => {
                stop();
                setMode("vapi");
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                mode === "vapi" ? "bg-ringaccent text-black" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Phone className="h-3.5 w-3.5" />
              Vapi Call
            </button>
          </div>
        )}
      </div>

      {!demo && mode === "vapi" ? (
        <RingVoiceButton
          onReview={(text) => {
            const prompt = text
              .split("\n")
              .filter((line) => line.startsWith("You: "))
              .join("\n")
              .slice(-4000);
            setMode("chat");
            if (prompt) setDraft(prompt);
          }}
        />
      ) : (
        <div className="rounded-2xl border border-ringborder/60 bg-ringcard/90 p-4 md:p-6 space-y-4 shadow-xl">
          <div role="log" className="min-h-[260px] max-h-[54vh] overflow-y-auto pr-1 space-y-4">
            {lines.length === 0 && (
              <div className="flex flex-col items-start justify-center py-8 space-y-4">
                <p className="text-sm text-zinc-400">
                  {demo
                    ? "Let’s draft an email. What’s the subject?"
                    : "Try asking Ring to check your inbox, upcoming events, or saved memories:"}
                </p>
                {!demo && (
                  <div className="flex flex-wrap gap-2">
                    {QUICK_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={busy}
                        onClick={() => void send(q)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700/80 bg-zinc-900/80 px-3.5 py-1.5 text-xs text-zinc-300 hover:border-ringaccent/50 hover:text-white transition-colors"
                      >
                        <Sparkles className="h-3 w-3 text-ringaccent" />
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {lines.map((line, i) => {
              const isUser = line.who === "You";
              return (
                <div key={i} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                  <span className="mb-1 text-[11px] font-medium text-zinc-500">{line.who}</span>
                  {line.result ? (
                    <ToolResultCard
                      action={line.result.action}
                      data={line.result.data}
                      disabled={busy || !!proposal}
                      onFollowUp={(prompt) => void send(prompt)}
                    />
                  ) : (
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                        isUser
                          ? "bg-ringaccent/15 text-zinc-100 border border-ringaccent/30"
                          : "bg-zinc-900/90 text-zinc-200 border border-zinc-800"
                      }`}
                    >
                      {line.text}
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={bottom} />
          </div>

          {demoDraft && (
            <div className="rounded-xl border border-ringaccent/30 bg-zinc-950/80 p-4 text-sm whitespace-pre-wrap break-words">
              <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-ringaccent">
                Sample draft
              </h2>
              {demoDraft}
            </div>
          )}

          {(isRecordingWhisper || liveDictation) && (
            <div className="rounded-xl border border-ringaccent/30 bg-ringaccent/5 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ringaccent">
                  {isRecordingWhisper
                    ? `Recording · ${60 - recordSeconds}s left to send`
                    : "Hearing:"}
                </span>
                {isRecordingWhisper && <span className="text-zinc-400">Whisper</span>}
              </div>
              {isRecordingWhisper && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-ringaccent transition-all duration-100"
                    style={{ width: `${Math.max(6, micLevel)}%` }}
                  />
                </div>
              )}
              {liveDictation && <p className="text-sm text-zinc-100">{liveDictation}</p>}
            </div>
          )}

          {notice && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice("")} aria-label="Dismiss notice">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {proposal ? (
            <div className="rounded-xl border border-ringaccent/40 bg-zinc-950/90 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold capitalize text-white">
                  Review: {proposal.action.replaceAll("_", " ")}
                </h2>
                <span className="text-[11px] text-ringaccent">Approval required</span>
              </div>
              <div className="grid gap-2.5 text-sm">
                {Object.entries(proposal.args).map(([key, value]) => (
                  <div key={key} className="rounded-lg bg-zinc-900/80 px-3 py-2 break-words whitespace-pre-wrap">
                    <span className="block text-[11px] uppercase tracking-wider text-zinc-400">{key}</span>
                    <span className="text-zinc-100">{value}</span>
                  </div>
                ))}
              </div>
              {DESTRUCTIVE_ACTIONS.has(proposal.action) && (
                <p className="text-xs text-amber-300">
                  Please verify every field above before confirming this action.
                </p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  disabled={busy}
                  onClick={() => decide("confirm")}
                  className="rounded-lg bg-ringaccent px-4 py-2 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
                >
                  {busy ? "Working…" : "Confirm"}
                </button>
                <button
                  disabled={busy}
                  onClick={() => decide("cancel")}
                  className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send(draft);
              }}
            >
              <input
                disabled={busy || !!phase}
                maxLength={4000}
                className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none disabled:opacity-60"
                aria-label="Message"
                placeholder={liveDictation || "Message Ring…"}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                type="submit"
                aria-label="Send"
                disabled={busy || !!phase || !draft.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-ringaccent px-4 py-3 text-sm font-semibold text-black hover:opacity-90 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              {canVoice && (!proposal || phase) && (
                <button
                  type="button"
                  disabled={!phase && busy}
                  onClick={() => {
                    if (isRecordingWhisper) {
                      finishWhisperRecording();
                    } else if (phase) {
                      stop();
                    } else {
                      voiceSession.current++;
                      active.current = true;
                      listen();
                    }
                  }}
                  className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 font-medium transition-colors disabled:opacity-50 ${
                    phase
                      ? "border-red-500/50 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                      : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-ringaccent/60"
                  }`}
                >
                  {phase ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  {isRecordingWhisper ? "Stop & send" : phase ? "Stop" : "Start voice"}
                </button>
              )}
              {isRecordingWhisper && (
                <button type="button" onClick={stop} className="px-2 py-2 text-zinc-300 underline underline-offset-4">
                  Discard
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  muted.current = ttsEnabled;
                  if (ttsEnabled && phase === "Speaking…") stop();
                  setTtsEnabled((v) => !v);
                }}
                title={ttsEnabled ? "Mute spoken replies" : "Enable spoken replies"}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 px-3 py-1.5 text-zinc-400 hover:text-white transition-colors"
              >
                {ttsEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                {ttsEnabled ? "Voice on" : "Muted"}
              </button>

              {(phase || busy) && (
                <span role="status" className={isRecordingWhisper ? "sr-only" : "text-ringaccent font-medium"}>
                  {phase || "Thinking…"}
                </span>
              )}
            </div>

            {!demo && !phase && !proposal && dialogue.current.length > saved && (
              <button
                type="button"
                disabled={busy}
                onClick={save}
                className="text-zinc-300 underline underline-offset-4 hover:text-white disabled:opacity-50"
              >
                Save conversation
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
