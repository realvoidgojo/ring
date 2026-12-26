"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeAudio } from "@/lib/api";
import { createEndpointDetector } from "@/lib/voice";

type UseVoiceOptions = {
  demo: boolean;
  busy: boolean;
  getDraft: () => string;
  setDraft: (value: string) => void;
  setNotice: (value: string) => void;
  onSend: (text: string) => Promise<void>;
  focusComposer: () => void;
};

export function useVoiceSession({
  demo,
  busy,
  getDraft,
  setDraft,
  setNotice,
  onSend,
  focusComposer,
}: UseVoiceOptions) {
  const [voicePhase, setVoicePhase] = useState("");
  const [dictating, setDictating] = useState<"idle" | "listening" | "finishing">("idle");
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [recorderAvailable, setRecorderAvailable] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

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
      if (restoreDraft) setDraft(baseDraftRef.current);
    },
    [setDraft, stopMediaHardware]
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
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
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
    return () => {
      stopVoice();
      stopDictation(false);
    };
  }, [stopDictation, stopVoice]);

  const finishWhisperVoiceTurn = useCallback(() => {
    if (mediaRecorder.current && mediaRecorder.current.state === "recording") {
      mediaRecorder.current.stop();
    } else {
      stopVoice();
    }
  }, [stopVoice]);

  const startWhisperVoiceTurn = useCallback(async () => {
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
        const detect = createEndpointDetector(1100);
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
          await onSend(text);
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
  }, [finishWhisperVoiceTurn, onSend, setNotice, stopMediaHardware, stopVoice]);

  const listenHandsFree = useCallback(() => {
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
        void onSend(text);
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
  }, [demo, onSend, recorderAvailable, setDraft, setNotice, startWhisperVoiceTurn, stopVoice]);

  const speak = useCallback(
    (reply: string, pause: boolean) => {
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
    },
    [listenHandsFree, stopVoice]
  );

  const startWhisperDictation = useCallback(async () => {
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
          const blob = new Blob(audioChunks.current, { type: recorder.mimeType || "audio/webm" });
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
  }, [setDraft, setNotice, stopMediaHardware]);

  const finishDictation = useCallback(
    async (andSend = false) => {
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
          const text = getDraft().trim();
          if (text) await onSend(text);
        } else {
          focusComposer();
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

      let finalDraft = getDraft().trim();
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
        await onSend(finalDraft);
      } else {
        focusComposer();
      }
    },
    [dictating, focusComposer, getDraft, onSend, setDraft, setNotice, stopDictation, stopMediaHardware]
  );

  const startDictation = useCallback(() => {
    if (dictating !== "idle" || busy) return;
    stopVoice();
    setNotice("");
    baseDraftRef.current = getDraft();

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
  }, [busy, demo, dictating, getDraft, recorderAvailable, setDraft, setNotice, startWhisperDictation, stopVoice]);

  const startHandsFreeVoice = useCallback(() => {
    voiceSession.current++;
    activeVoice.current = true;
    listenHandsFree();
  }, [listenHandsFree]);

  const toggleTts = useCallback(() => {
    muted.current = ttsEnabled;
    if (ttsEnabled && voicePhase === "Speaking…") stopVoice();
    setTtsEnabled((v) => !v);
  }, [stopVoice, ttsEnabled, voicePhase]);

  return {
    voicePhase,
    setVoicePhase,
    isVoiceActive: () => activeVoice.current,
    dictating,
    micLevel,
    ttsEnabled,
    toggleTts,
    canVoice: demo ? speechAvailable : speechAvailable || recorderAvailable,
    hasActiveRecorder: () => !!mediaRecorder.current,
    startHandsFreeVoice,
    stopVoice,
    finishWhisperVoiceTurn,
    speak,
    startDictation,
    stopDictation,
    finishDictation,
  };
}
