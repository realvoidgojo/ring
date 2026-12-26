"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AudioLines,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Mic,
  Phone,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { RingVoiceButton } from "./RingVoiceButton";
import {
  createConversation,
  postAuthenticated,
  streamAssistantTurn,
  transcribeAudio,
  updateConversation,
} from "@/lib/api";
import { getRealUserId } from "@/lib/user";
import {
  ActionReview,
  ToolResultCard,
  type Line,
  type Proposal,
} from "./ToolCards";
import { turnHistory, createEndpointDetector, formatToolContext } from "@/lib/voice";

const QUICK_PROMPTS = [
  "Check recent emails",
  "What is on my calendar?",
  "Search my memory",
  "Draft an email",
];

type ExtractedSummary = {
  tasks: Array<{ id: string; title: string; status: string }>;
  reminders: Array<{ id: string; title: string; remind_at: string }>;
  memories: Array<{ id?: string; node_type?: string; text?: string; summary?: string }>;
};

export function Assistant({
  tag = "chat",
  demo = false,
  initialConversationId,
  initialLines,
  initialDialogue,
  initialSummary,
  extractedSummary,
}: {
  tag?: string;
  demo?: boolean;
  initialConversationId?: string;
  initialLines?: Line[];
  initialDialogue?: string[];
  initialSummary?: string;
  extractedSummary?: ExtractedSummary;
}) {
  const [mode, setMode] = useState<"chat" | "vapi">("chat");
  const [lines, setLines] = useState<Line[]>(initialLines ?? []);
  const [draft, setDraft] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [voicePhase, setVoicePhase] = useState("");
  const [dictating, setDictating] = useState<"idle" | "listening" | "finishing">("idle");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [recorderAvailable, setRecorderAvailable] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [demoDraft, setDemoDraft] = useState("");
  const [conversationId, setConversationId] = useState<string | undefined>(initialConversationId);
  const [memoryStatus, setMemoryStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [showExtracted, setShowExtracted] = useState(false);

  const activeVoice = useRef(false);
  const voiceSession = useRef(0);
  const dictateSession = useRef(0);
  const muted = useRef(false);
  const mic = useRef<any>(undefined);
  const dictateRec = useRef<any>(undefined);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const mediaStream = useRef<MediaStream | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const meterTimer = useRef<number | undefined>(undefined);
  const previewTimer = useRef<number | undefined>(undefined);
  const previewAbort = useRef<AbortController | null>(null);
  const peakAudio = useRef(0);
  const audioChunks = useRef<Blob[]>([]);
  const baseDraftRef = useRef("");
  const dialogue = useRef<string[]>(initialDialogue ?? []);
  const linesRef = useRef<Line[]>(initialLines ?? []);
  const conversationIdRef = useRef<string | undefined>(initialConversationId);
  const extractedCountRef = useRef<number>(initialDialogue?.length ?? 0);
  const bottom = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  useEffect(() => {
    conversationIdRef.current = initialConversationId;
    setConversationId(initialConversationId);
    setLines(initialLines ?? []);
    linesRef.current = initialLines ?? [];
    dialogue.current = initialDialogue ?? [];
    extractedCountRef.current = initialDialogue?.length ?? 0;
    setProposal(undefined);
    setNotice("");
    setMemoryStatus("idle");
  }, [initialConversationId, initialLines, initialDialogue]);

  // Auto-resize composer textarea smoothly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const stopMediaHardware = useCallback(() => {
    if (meterTimer.current) window.clearInterval(meterTimer.current);
    if (previewTimer.current) window.clearInterval(previewTimer.current);
    meterTimer.current = undefined;
    previewTimer.current = undefined;
    previewAbort.current?.abort();
    previewAbort.current = null;
    setMicLevel(0);
    audioCtx.current?.close().catch(() => {});
    audioCtx.current = null;
    mediaStream.current?.getTracks().forEach((t) => t.stop());
    mediaStream.current = null;
    mediaRecorder.current = null;
    audioChunks.current = [];
  }, []);

  const stopDictation = useCallback(
    (restoreDraft = false) => {
      dictateSession.current++;
      try {
        dictateRec.current?.abort();
      } catch {
        /* Ignore abort error if already stopped. */
      }
      dictateRec.current = undefined;
      if (mediaRecorder.current && mediaRecorder.current.state !== "inactive") {
        mediaRecorder.current.onstop = null;
        mediaRecorder.current.stop();
      }
      stopMediaHardware();
      setDictating("idle");
      if (restoreDraft) {
        setDraft(baseDraftRef.current);
      }
    },
    [stopMediaHardware]
  );

  const stopVoice = useCallback(() => {
    activeVoice.current = false;
    voiceSession.current++;
    try {
      mic.current?.abort();
    } catch {
      /* Ignore abort error. */
    }
    mic.current = undefined;
    if (mediaRecorder.current && mediaRecorder.current.state !== "inactive") {
      mediaRecorder.current.onstop = null;
      mediaRecorder.current.stop();
    }
    stopMediaHardware();
    window.speechSynthesis?.cancel();
    setVoicePhase("");
  }, [stopMediaHardware]);

  useEffect(() => {
    const hasRecognition = Boolean(
      typeof window !== "undefined" &&
        ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
    );
    const hasMediaRecorder = Boolean(
      typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof MediaRecorder !== "undefined"
    );
    setSpeechAvailable(hasRecognition);
    setRecorderAvailable(hasMediaRecorder);

    const handleNewChat = () => {
      stopVoice();
      stopDictation(false);
      conversationIdRef.current = undefined;
      setConversationId(undefined);
      setLines([]);
      linesRef.current = [];
      dialogue.current = [];
      extractedCountRef.current = 0;
      setProposal(undefined);
      setDraft("");
      setNotice("");
      setDemoDraft("");
      setMemoryStatus("idle");
      setMode("chat");
    };

    window.addEventListener("ring:new-chat", handleNewChat);
    return () => {
      window.removeEventListener("ring:new-chat", handleNewChat);
      stopVoice();
      stopDictation(false);
      // Extract unextracted turns on unmount cleanly without blocking UI
      if (!demo && conversationIdRef.current && dialogue.current.length > extractedCountRef.current) {
        void updateConversation(
          conversationIdRef.current,
          {
            transcript: dialogue.current.join("\n"),
            messages: linesRef.current,
            extract: true,
          },
          true
        ).catch(() => {});
      }
    };
  }, [demo, stopDictation, stopVoice]);

  useEffect(() => {
    const list = log.current;
    if (!list || !follow.current) return;
    list.scrollTop = list.scrollHeight;
  }, [lines, proposal]);

  const persistThread = useCallback(
    async (
      nextLines: Line[],
      nextDialogue: string[],
      options: { extract?: boolean; keepalive?: boolean } = {}
    ) => {
      if (demo || nextDialogue.length === 0) return;
      const transcript = nextDialogue.join("\n");
      const extract = options.extract ?? false;
      try {
        if (!conversationIdRef.current) {
          const userId = (await getRealUserId()) || "";
          const created = await createConversation(userId, transcript, [tag], {
            messages: nextLines,
            extract,
          });
          const newId = created?.conversation?.id;
          if (newId) {
            conversationIdRef.current = newId;
            setConversationId(newId);
            if (typeof window !== "undefined" && window.location.pathname === "/dashboard") {
              window.history.replaceState(null, "", `/dashboard/conversations/${newId}`);
            }
          }
        } else {
          await updateConversation(
            conversationIdRef.current,
            {
              transcript,
              messages: nextLines,
              extract,
            },
            options.keepalive ?? false
          );
        }
        if (extract) {
          extractedCountRef.current = nextDialogue.length;
          setMemoryStatus("saved");
        } else {
          setMemoryStatus((prev) => (prev === "saved" ? "idle" : prev));
        }
        window.dispatchEvent(new CustomEvent("ring:conversations-updated"));
      } catch {
        /* Keep local thread intact if network is briefly unavailable. */
      }
    },
    [demo, tag]
  );

  // --- Hands-free Voice Mode (650ms endpoint VAD + Whisper / Web Speech) ---
  async function startWhisperVoiceTurn() {
    const session = voiceSession.current;
    setVoicePhase("Listening…");
    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") {
      setNotice("Microphone recording is not supported in this browser.");
      stopVoice();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!activeVoice.current || session !== voiceSession.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStream.current = stream;
      peakAudio.current = 0;
      const startedAt = performance.now();

      try {
        const ctx = new AudioContext();
        audioCtx.current = ctx;
        if (ctx.state === "suspended") await ctx.resume();
        if (!activeVoice.current || voiceSession.current !== session) return;
        const detect = createEndpointDetector(650);
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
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
          const endpoint = detect(rms, performance.now());
          if (endpoint === "send") {
            finishWhisperVoiceTurn();
          } else if (endpoint === "waiting" && performance.now() - startedAt >= 12000) {
            stopVoice();
            setNotice("No speech detected.");
          }
        }, 50);
      } catch {
        peakAudio.current = 1;
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { audioBitsPerSecond: 24000 });
      } catch {
        recorder = new MediaRecorder(stream);
      }
      mediaRecorder.current = recorder;
      audioChunks.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunks.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (session !== voiceSession.current) return;
        const chunks = audioChunks.current;
        const heardAudio = peakAudio.current >= 0.012;
        stopMediaHardware();
        if (!activeVoice.current || chunks.length === 0) {
          setVoicePhase("");
          return;
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (!heardAudio || blob.size < 900) {
          setNotice("No speech detected. Try again.");
          setVoicePhase("");
          activeVoice.current = false;
          return;
        }
        setVoicePhase("Transcribing…");
        try {
          const lang = (navigator.language || "en").split("-")[0] || "en";
          const res = await transcribeAudio(blob, lang);
          if (session !== voiceSession.current) return;
          const text = (res.text || "").trim();
          if (!text) {
            setNotice("Didn't catch that. Try again or type below.");
            setVoicePhase("");
            activeVoice.current = false;
            return;
          }
          await send(text);
        } catch {
          if (session !== voiceSession.current) return;
          setNotice("Voice transcription failed. Type your message below.");
          setVoicePhase("");
          activeVoice.current = false;
        }
      };

      recorder.start();
    } catch {
      if (session !== voiceSession.current) return;
      stopMediaHardware();
      activeVoice.current = false;
      setVoicePhase("");
      setNotice("Microphone permission denied.");
    }
  }

  function finishWhisperVoiceTurn() {
    if (mediaRecorder.current && mediaRecorder.current.state === "recording") {
      mediaRecorder.current.stop();
    } else {
      stopVoice();
    }
  }

  function listenHandsFree() {
    if (!activeVoice.current) return;
    setNotice("");
    const preferWhisper =
      typeof sessionStorage !== "undefined" &&
      sessionStorage.getItem("ring_prefer_whisper") === "1";

    const Recognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!demo && (preferWhisper || !Recognition)) {
      void startWhisperVoiceTurn();
      return;
    }
    if (!Recognition) {
      stopVoice();
      setNotice("Voice input isn't supported in this browser.");
      return;
    }

    const input = new Recognition();
    mic.current = input;
    input.lang = navigator.language;
    input.interimResults = true;
    let heard = false;

    input.onresult = (event: any) => {
      if (!activeVoice.current || mic.current !== input || heard) return;
      let text = "";
      let isFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
        if (event.results[i].isFinal) isFinal = true;
      }
      if (text.trim()) setDraft(text);
      if (isFinal && text.trim()) {
        heard = true;
        setDraft("");
        void send(text);
      }
    };

    input.onend = () => {
      if (!heard && activeVoice.current && mic.current === input) {
        stopVoice();
        setNotice("No speech detected.");
      }
    };

    input.onerror = (event: any) => {
      if (activeVoice.current && mic.current === input) {
        const errCode = event?.error;
        if (!demo && recorderAvailable && (errCode === "network" || errCode === "service-not-allowed")) {
          try {
            sessionStorage.setItem("ring_prefer_whisper", "1");
          } catch {
            /* Ignore storage failures. */
          }
          mic.current = undefined;
          void startWhisperVoiceTurn();
          return;
        }
        stopVoice();
        setNotice(errCode === "not-allowed" ? "Microphone permission denied." : "Voice stopped.");
      }
    };

    setVoicePhase("Listening…");
    try {
      input.start();
    } catch {
      if (!demo && recorderAvailable) {
        void startWhisperVoiceTurn();
      } else {
        stopVoice();
        setNotice("Could not start microphone.");
      }
    }
  }

  function speak(reply: string, pause: boolean) {
    if (!activeVoice.current) return;
    const session = voiceSession.current;
    if (muted.current || !window.speechSynthesis) {
      if (pause) {
        activeVoice.current = false;
        setVoicePhase("");
      } else {
        listenHandsFree();
      }
      return;
    }
    setVoicePhase("Speaking…");
    const speech = new SpeechSynthesisUtterance(reply);
    speech.lang = navigator.language;
    speech.onend = () => {
      if (!activeVoice.current || session !== voiceSession.current) return;
      if (pause) {
        activeVoice.current = false;
        setVoicePhase("");
      } else {
        listenHandsFree();
      }
    };
    speech.onerror = () => {
      if (activeVoice.current && session === voiceSession.current) stopVoice();
    };
    window.speechSynthesis.speak(speech);
  }

  // --- Fast Composer Dictation (direct words into composer box) ---
  async function startWhisperDictation() {
    const session = ++dictateSession.current;
    setDictating("listening");
    setNotice("");

    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") {
      setNotice("Microphone recording is not supported in this browser.");
      setDictating("idle");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (session !== dictateSession.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStream.current = stream;
      audioChunks.current = [];
      peakAudio.current = 0;
      let lastVoicedAt = 0;
      let lastPreviewChunks = 0;
      let previewInFlight = false;

      try {
        const ctx = new AudioContext();
        audioCtx.current = ctx;
        if (ctx.state === "suspended") await ctx.resume();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        meterTimer.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          if (rms > peakAudio.current) peakAudio.current = rms;
          if (rms >= 0.012) lastVoicedAt = performance.now();
          setMicLevel(Math.min(100, Math.round(rms * 400)));
        }, 60);
      } catch {
        peakAudio.current = 1;
        lastVoicedAt = performance.now();
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { audioBitsPerSecond: 24000 });
      } catch {
        recorder = new MediaRecorder(stream);
      }
      mediaRecorder.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunks.current.push(ev.data);
      };

      const lang = (navigator.language || "en").split("-")[0] || "en";

      // Stream live partial transcripts into composer every 1.4s while speech is active
      previewTimer.current = window.setInterval(async () => {
        if (session !== dictateSession.current || previewInFlight) return;
        const chunksCount = audioChunks.current.length;
        if (chunksCount === 0 || chunksCount === lastPreviewChunks) return;
        if (performance.now() - lastVoicedAt > 2500 && lastPreviewChunks > 0) return;

        previewInFlight = true;
        lastPreviewChunks = chunksCount;
        const controller = new AbortController();
        previewAbort.current = controller;
        try {
          const blob = new Blob(audioChunks.current, {
            type: recorder.mimeType || "audio/webm",
          });
          const res = await transcribeAudio(blob, lang, controller.signal);
          if (session !== dictateSession.current) return;
          const liveText = (res.text || "").trim();
          if (liveText) {
            const prefix = baseDraftRef.current.trim();
            setDraft(prefix ? `${prefix} ${liveText}` : liveText);
          }
        } catch {
          /* Ignore aborted or transient preview failures; final flush still runs. */
        } finally {
          previewInFlight = false;
        }
      }, 1400);

      recorder.start(1000);
    } catch {
      if (session !== dictateSession.current) return;
      stopMediaHardware();
      setDictating("idle");
      setNotice("Microphone permission denied.");
    }
  }

  async function finishDictation(andSend = false) {
    if (dictating !== "listening") return;
    const session = dictateSession.current;

    if (dictateRec.current) {
      try {
        dictateRec.current.stop();
      } catch {
        /* Ignore stop failure. */
      }
      dictateRec.current = undefined;
      dictateSession.current++;
      setDictating("idle");
      if (andSend) {
        const text = draft.trim();
        if (text) await send(text);
      } else {
        textareaRef.current?.focus();
      }
      return;
    }

    const recorder = mediaRecorder.current;
    if (!recorder || recorder.state === "inactive") {
      stopDictation(false);
      return;
    }

    setDictating("finishing");
    previewAbort.current?.abort();
    const mime = recorder.mimeType || "audio/webm";

    await new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      recorder.stop();
    });

    const finalChunks = [...audioChunks.current];
    const heard = peakAudio.current >= 0.01;
    stopMediaHardware();

    if (session !== dictateSession.current) return;

    let finalDraft = draft.trim();
    if (heard && finalChunks.length > 0) {
      try {
        const blob = new Blob(finalChunks, { type: mime });
        if (blob.size >= 600) {
          const lang = (navigator.language || "en").split("-")[0] || "en";
          const res = await transcribeAudio(blob, lang);
          const clean = (res.text || "").trim();
          if (clean) {
            const prefix = baseDraftRef.current.trim();
            finalDraft = prefix ? `${prefix} ${clean}` : clean;
            setDraft(finalDraft);
          }
        }
      } catch {
        setNotice("Could not transcribe audio. Edit text or type below.");
      }
    }

    dictateSession.current++;
    setDictating("idle");
    if (andSend && finalDraft) {
      await send(finalDraft);
    } else {
      textareaRef.current?.focus();
    }
  }

  function startDictation() {
    if (dictating !== "idle" || busy) return;
    stopVoice();
    setNotice("");
    baseDraftRef.current = draft;

    const preferWhisper =
      !demo &&
      typeof sessionStorage !== "undefined" &&
      sessionStorage.getItem("ring_prefer_whisper") === "1";

    const Recognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (preferWhisper || !Recognition) {
      if (!demo && recorderAvailable) {
        void startWhisperDictation();
      } else {
        setNotice("Dictation is not supported in this browser.");
      }
      return;
    }

    const session = ++dictateSession.current;
    const input = new Recognition();
    dictateRec.current = input;
    input.continuous = true;
    input.interimResults = true;
    input.lang = navigator.language;
    setDictating("listening");

    let committed = "";
    input.onresult = (event: any) => {
      if (session !== dictateSession.current || dictateRec.current !== input) return;
      let interim = "";
      committed = "";
      for (let i = 0; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) committed += chunk;
        else interim += chunk;
      }
      const spoken = `${committed}${interim}`.trim();
      const prefix = baseDraftRef.current.trim();
      setDraft(spoken ? (prefix ? `${prefix} ${spoken}` : spoken) : baseDraftRef.current);
    };

    input.onerror = (event: any) => {
      if (session !== dictateSession.current || dictateRec.current !== input) return;
      const errCode = event?.error;
      dictateRec.current = undefined;
      if (!demo && recorderAvailable && (errCode === "network" || errCode === "service-not-allowed")) {
        try {
          sessionStorage.setItem("ring_prefer_whisper", "1");
        } catch {
          /* Ignore storage errors. */
        }
        void startWhisperDictation();
        return;
      }
      setDictating("idle");
      if (errCode !== "aborted" && errCode !== "no-speech") {
        setNotice(errCode === "not-allowed" ? "Microphone permission denied." : "Dictation stopped.");
      }
    };

    input.onend = () => {
      if (session === dictateSession.current && dictateRec.current === input) {
        dictateRec.current = undefined;
        setDictating("idle");
      }
    };

    try {
      input.start();
    } catch {
      dictateRec.current = undefined;
      if (!demo && recorderAvailable) {
        void startWhisperDictation();
      } else {
        setDictating("idle");
        setNotice("Could not start microphone.");
      }
    }
  }

  async function send(text: string, label?: string) {
    const message = text.trim();
    if (!message) return;
    setBusy(true);
    setDraft("");
    setNotice("");
    follow.current = true;
    if (activeVoice.current) setVoicePhase("Thinking…");

    const userLine: Line = { who: "You", text: label ?? message };
    const placeholderIndex = linesRef.current.length + 1;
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
        speak(reply, step >= 4);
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
      if (data.pending) {
        setProposal(data as Proposal);
      } else if (data.result !== undefined && data.result !== null && data.action) {
        const source = data.action === "memory_search" ? "Memory" : "Google";
        finalLines = [
          ...finalLines,
          { who: source, result: { action: data.action, data: data.result } },
        ];
        const ctx = formatToolContext(data.action, data.result);
        if (ctx) dialogue.current.push(ctx);
      }
      setLines(finalLines);
      linesRef.current = finalLines;
      void persistThread(finalLines, dialogue.current, { extract: false });
      speak(data.reply, !!data.pending);
    } catch (err: any) {
      stopVoice();
      const filtered = linesRef.current.filter((_, idx) => idx !== placeholderIndex);
      setLines(filtered);
      linesRef.current = filtered;
      setNotice(err?.message || "Could not reach Ring. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function decide(choice: "confirm" | "cancel") {
    if (!proposal) return;
    follow.current = true;
    const executedAction = proposal.action;
    stopVoice();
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
        task_create: "Task added.", reminder_create: "Reminder set.", memory_save: "Saved to memory.",
      };
      const statusText = choice === "cancel" ? "Cancelled." : saved[executedAction] ?? "Completed.";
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
      void persistThread(nextLines, dialogue.current, { extract: false });
    } catch (err: any) {
      setNotice(err?.message || "Could not confirm action. Check Apps before retrying.");
    } finally {
      setBusy(false);
      setProposal(undefined);
    }
  }

  async function extractToMemory() {
    if (demo || dialogue.current.length === 0 || memoryStatus === "saving") return;
    setMemoryStatus("saving");
    await persistThread(linesRef.current, dialogue.current, { extract: true });
  }

  const canVoice = demo ? speechAvailable : speechAvailable || recorderAvailable;
  const extractedCount =
    (extractedSummary?.tasks?.length || 0) +
    (extractedSummary?.reminders?.length || 0) +
    (extractedSummary?.memories?.length || 0);

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-[#141416] text-zinc-100">
      {/* Subtle top strip for title, Voice Call switcher, and Memory extraction */}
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

          <div className="flex items-center gap-2">
            {lines.length > 0 && mode === "chat" && (
              <button
                type="button"
                disabled={memoryStatus === "saving"}
                onClick={() => void extractToMemory()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 transition-colors duration-150 disabled:opacity-50"
              >
                <Brain className="h-3.5 w-3.5" />
                {memoryStatus === "saving"
                  ? "Saving…"
                  : memoryStatus === "saved"
                    ? "Saved to memory"
                    : "Save to memory"}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                muted.current = ttsEnabled;
                if (ttsEnabled && voicePhase === "Speaking…") stopVoice();
                setTtsEnabled((v) => !v);
              }}
              aria-label={ttsEnabled ? "Mute spoken replies" : "Enable spoken replies"}
              title={ttsEnabled ? "Mute spoken replies" : "Enable spoken replies"}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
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
                  stopVoice();
                  stopDictation(false);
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
          {/* Scrollable Message Thread */}
          <div
            ref={log}
            role="log"
            aria-label="Conversation"
            onScroll={(e) => {
              const list = e.currentTarget;
              follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 56;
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
                          onClick={() => void send(q)}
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
                    const isUser = line.who === "You";
                    if (isUser) {
                      return (
                        <div key={i} className="flex justify-end">
                          <div className="max-w-[85%] md:max-w-[75%] rounded-2xl bg-zinc-800 px-4 py-2.5 text-sm leading-relaxed text-zinc-100 whitespace-pre-wrap break-words">
                            {line.text}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={i} className="flex flex-col items-start space-y-1.5">
                        {line.result ? (
                          <ToolResultCard
                            action={line.result.action}
                            data={line.result.data}
                            disabled={busy || !!proposal || !!voicePhase}
                            onFollowUp={(prompt, label) => void send(prompt, label)}
                          />
                        ) : (
                          <div className="w-full text-sm leading-relaxed text-zinc-100 whitespace-pre-wrap break-words">
                            {line.text || (busy ? "…" : "")}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {proposal && <ActionReview proposal={proposal} busy={busy} decide={decide} />}
                  <div ref={bottom} />
                </div>
              )}
            </div>
          </div>

          {/* Bottom Composer Container */}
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
                <button type="button" onClick={() => setNotice("")} aria-label="Dismiss notice">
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
                  {voicePhase === "Listening…" && mediaRecorder.current && (
                    <button
                      type="button"
                      onClick={finishWhisperVoiceTurn}
                      className="rounded-lg bg-zinc-800 px-2.5 py-1 text-zinc-200 hover:bg-zinc-700"
                    >
                      Send now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopVoice}
                    className="inline-flex items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 text-red-200 hover:bg-red-500/25"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                </div>
              </div>
            )}

            {!proposal && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (dictating === "listening") {
                    void finishDictation(true);
                  } else {
                    void send(draft);
                  }
                }}
                className="rounded-2xl border border-zinc-700/80 bg-zinc-900/95 px-3 py-2 focus-within:border-zinc-500 transition-colors duration-150"
              >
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
                        onClick={() => stopDictation(true)}
                        aria-label="Cancel dictation"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={dictating === "finishing"}
                        onClick={() => void finishDictation(false)}
                        aria-label="Finish dictation"
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-800 text-white hover:bg-zinc-700 disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    maxLength={4000}
                    disabled={busy || !!voicePhase || dictating === "finishing"}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        if (dictating === "listening") {
                          void finishDictation(true);
                        } else if (draft.trim() && !busy) {
                          void send(draft);
                        }
                      }
                    }}
                    aria-label="Message"
                    placeholder={dictating === "listening" ? "Speak now…" : "Ask anything"}
                    className="min-w-0 flex-1 resize-none bg-transparent py-2 pl-1 text-sm text-white placeholder:text-zinc-500 focus:outline-none disabled:opacity-60 max-h-40 overflow-y-auto"
                  />

                  <div className="flex items-center gap-1 shrink-0 pb-0.5">
                    {canVoice && dictating === "idle" && !voicePhase && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={startDictation}
                          aria-label="Dictate"
                          title="Dictate"
                          className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150 disabled:opacity-50"
                        >
                          <Mic className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            voiceSession.current++;
                            activeVoice.current = true;
                            listenHandsFree();
                          }}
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
                      disabled={
                        busy ||
                        !!voicePhase ||
                        dictating === "finishing" ||
                        (!draft.trim() && dictating !== "listening")
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:bg-zinc-200 transition-colors duration-150 disabled:bg-zinc-800 disabled:text-zinc-500"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
