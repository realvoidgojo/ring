"use client";

import Vapi from "@vapi-ai/web";
import { Mic, MicOff, Radio, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";

import {
  createConversation, createReminder, createTask, getMemoryProfile, listConversations, listTasks, patchTask, retrieveContext, listReminders,
  listCalendarEvents, scheduleEvent, scheduleEventHybrid, searchDrive, readDriveFile, listEmails, draftEmail,
  listNotes, getNote, createNote, updateNote, deleteNote, summarizeNote
} from "@/lib/api";
import { isDemoUser, getRealUserId, MOCK_USER_ID } from "@/lib/user";
import { getInternetISTTime, formatIST } from "@/lib/time";

type VoiceState = "idle" | "initializing" | "listening" | "processing" | "speaking";

const assistantId = process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID || "";
const publicKey = process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY || "";

interface RingVoiceButtonProps {
  tags?: string[];
}

export function RingVoiceButton({ tags }: RingVoiceButtonProps) {
  const [state, setState] = useState<VoiceState>("idle");
  const [isCallActive, setIsCallActive] = useState(false);
  const [transcript, setTranscript] = useState("");
  const router = useRouter();
  const vapiRef = useRef<Vapi | null>(null);
  const transcriptRef = useRef("");
  const lastScheduledRef = useRef("");
  const hasSavedRef = useRef(false);
  const transcriptContainerRef = useRef<HTMLDivElement>(null);


  useEffect(() => {
    if (transcriptContainerRef.current) {
      transcriptContainerRef.current.scrollTop = transcriptContainerRef.current.scrollHeight;
    }
  }, [transcript]);

  const runToolCall = async (toolCall: any) => {
    const name = toolCall?.function?.name || toolCall?.name;
    const argsRaw = toolCall?.function?.arguments || toolCall?.arguments || "{}";
    console.log(`DEBUG: runToolCall name='${name}' args=`, argsRaw);
    let args: Record<string, any> = {};
    try {
      args = typeof argsRaw === "string" ? JSON.parse(argsRaw || "{}") : argsRaw;
    } catch {
      console.error("DEBUG: Failed to parse tool arguments", argsRaw);
      args = {};
    }

    const userId = await getRealUserId() || MOCK_USER_ID;

    // Existing Tools
    if (name === "create_reminder") {
      try {
        await createReminder(userId, { title: args.title, body: args.body, remind_at: args.datetime || args.remind_at });
        return { ok: true };
      } catch (err: unknown) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (name === "search_memory") {
      try {
        return await retrieveContext(userId, args.query);
      } catch (err: unknown) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (name === "create_task") {
      try {
        await createTask(userId, { title: args.title, description: args.description, due_date: args.due_date });
        return { ok: true };
      } catch (err: unknown) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    // Google Workspace Tools
    if (name === "list_calendar_events") {
      try {
        return await listCalendarEvents(userId);
      } catch (err: any) {
        return { ok: false, error: err.message };
      }
    }
    if (name === "schedule_google_meeting") {
      try {
        console.log("🛑 [VAPI TOOL TRIGGERED] Tool Name:", name, "Args:", args);
        console.log("🛑 [VAPI TRANSCRIPT] Current transcript length:", transcriptRef.current?.length);
        console.log("🛑 [BACKEND REQUEST] Sending transcript to hybrid route...");

        const response = await scheduleEventHybrid(userId, transcriptRef.current, args);
        console.log("🛑 [BACKEND RESPONSE] Parsed Body:", response);

        if (response && response.error) {
          console.error("🛑 [BACKEND ERROR] refused to create event:", response.error);
          const result = { error: response.error };
          console.log("🛑 [RETURNING TO VAPI] Payload:", result);
          return result;
        }

        const result = { ok: true };
        console.log("🛑 [RETURNING TO VAPI] Payload:", result);
        return result;

      } catch (error: unknown) {
        console.error("🛑 [NETWORK/EXECUTION ERROR] scheduling event:", error);
        const result = {
          error: error instanceof Error ? error.message : "Failed to schedule the calendar event. Please tell the user there was a system error."
        };
        console.log("🛑 [RETURNING TO VAPI] Payload:", result);
        return result;
      }
    }
    if (name === "search_google_drive") {
      try {
        return await searchDrive(userId, args.query);
      } catch (err: any) {
        return { ok: false, error: err.message };
      }
    }
    if (name === "read_google_doc") {
      try {
        return await readDriveFile(userId, args.file_id);
      } catch (err: any) {
        return { ok: false, error: err.message };
      }
    }
    if (name === "read_recent_emails") {
      try {
        return await listEmails(userId);
      } catch (err: any) {
        return { ok: false, error: err.message };
      }
    }
    if (name === "draft_gmail_reply") {
      try {
        await draftEmail(userId, { to: args.to, subject: args.subject, body: args.body });
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err.message };
      }
    }

    // Notion Notes Tools
    if (name === "search_notion_notes") {
      try {
        return await listNotes(userId, args.query || "");
      } catch (err: any) {
        return { ok: false, error: err.message };
      }
    }

    // NOTION TOOLS: Now handled by the backend webhook!
    if (name.includes("notion_note")) {
      console.log(`🛑 [CLIENT-TOOL] Skipping ${name} - handled by server-side webhook.`);
      // We don't return anything to prevent interfering with the server-side tool result
      return; 
    }

    if (name === "update_task_status") {
      try {
        const tasks = await listTasks(userId);
        const task = tasks.find((t) => t.id === args.task_id || t.title.toLowerCase() === String(args.title || "").toLowerCase());
        if (!task) return { ok: false, error: "task_not_found" };
        await patchTask(userId, task.id, { status: args.status });
        return { ok: true };
      } catch (err: unknown) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: false, error: "unsupported_tool" };
  };

  useEffect(() => {
    if (!publicKey) return;
    
    // Initialize Vapi client if not already present
    if (!vapiRef.current) {
      vapiRef.current = new Vapi(publicKey);
    }
    const client = vapiRef.current;

    const hasTriggeredRef = { current: false };

    client.on("call-start", () => {
      setState("listening");
      setIsCallActive(true);
      hasTriggeredRef.current = false;
    });
    client.on("speech-start", () => setState("speaking"));
    client.on("speech-end", () => setState("processing"));

    client.on("error", (error: any) => {
      const errorMsg = typeof error === 'string' ? error : (error.message || "");
      if (errorMsg.includes("ejection") || errorMsg.includes("Meeting has ended")) {
        console.log("🟡 [VAPI] Suppression of internal ejection error.");
        return;
      }
      console.error("🛑 [VAPI ERROR]", error);
      // Only reset if it's truly broken or connection failed
      if (errorMsg.includes("connection") || errorMsg.includes("network") || errorMsg.includes("auth")) {
        setState("idle");
        setIsCallActive(false);
      }
    });

    client.on("message", async (message: any) => {
      if (message.type === "transcript" && message.transcriptType === "final") {
        setTranscript((prev) => `${prev}\n${message.transcript}`.trim());
        transcriptRef.current = `${transcriptRef.current}\n${message.transcript}`.trim();

        const lowTranscript = message.transcript.toLowerCase();
        const isAssistant = message.role === "assistant";
        const hasScheduleIntent = lowTranscript.includes("scheduling") ||
          lowTranscript.includes("calendar");

        if (isAssistant && hasScheduleIntent && lastScheduledRef.current !== message.transcript) {
          lastScheduledRef.current = message.transcript;
          const userId = await getRealUserId() || MOCK_USER_ID;

          try {
            await scheduleEventHybrid(userId, transcriptRef.current);
          } catch (error) {
            console.error("Hybrid schedule failed:", error);
          }
        }
      }


      if (message.type === "tool-calls") {
        console.log("🛑 [VAPI TOOL-CALLS] Received tool calls:", message.toolCallList);
        
        // Vapi Limitation: Client tools cannot return results directly via "tool-call-results".
        // Instead, Vapi resolves them immediately with an empty payload. To feed the data back,
        // we must inject it into the conversation as a system message and trigger a new response.
        message.toolCallList.forEach(async (toolCall: any) => {
          try {
            const resultObj = await runToolCall(toolCall);
            const resultStr = typeof resultObj === "string" ? resultObj : JSON.stringify(resultObj);
            console.log(`🛑 [VAPI TOOL RESULT] Tool ${toolCall.id} result:`, resultStr);
            
            if (vapiRef.current) {
              vapiRef.current.send({
                type: "add-message",
                message: {
                  role: "system",
                  content: `SYSTEM NOTIFICATION: The frontend client executed the action '${toolCall.function?.name}'. The result data is: ${resultStr}. Please synthesize this data and respond to the user.`
                },
                triggerResponseEnabled: true
              });
            }
          } catch (err: any) {
            console.error(`🛑 [VAPI TOOL ERROR] ${toolCall.id} failed:`, err);
            if (vapiRef.current) {
              vapiRef.current.send({
                type: "add-message",
                message: {
                  role: "system",
                  content: `SYSTEM NOTIFICATION: The frontend client action '${toolCall.function?.name}' failed with error: ${err.message}. Please inform the user.`
                },
                triggerResponseEnabled: true
              });
            }
          }
        });
      }
    });
    client.on("call-end", async () => {
      await handleCallEnd();
    });

    return () => {
      // Don't nullify ref here to allow reuse, but stop any active call
      if (vapiRef.current) {
        vapiRef.current.stop();
        // Remove all listeners to prevent memory leaks and duplicate triggers
        vapiRef.current.removeAllListeners();
      }
    };
  }, [publicKey]); // Added publicKey as dependency

  const handleCallEnd = async () => {
    if (hasSavedRef.current) return;
    hasSavedRef.current = true;

    setState("idle");
    setIsCallActive(false);
    const currentTranscript = transcriptRef.current.trim();
    if (currentTranscript) {
      try {
        const userId = await getRealUserId() || MOCK_USER_ID;
        const res = await createConversation(userId, currentTranscript, tags);
        if (res?.ai_error_type === "rate_limit") {
          window.alert("We're receiving too many requests right now. Your conversation is saved, but AI processing is delayed. Please try again in 40 seconds.");
        } else if (res?.ai_error_type === "other") {
          window.alert("AI extraction failed due to a server error. Your transcript was saved.");
        }
        setTimeout(() => router.refresh(), 500);
      } catch (err: unknown) {
        console.error("Failed to store conversation", err);
      }
    }
    setTranscript("");
    transcriptRef.current = "";
  };

  const startCall = async () => {
    if (await isDemoUser()) {
      window.alert("Voice assistant is only available for signed-in users. Please sign in to experience the full power of Ring AI.");
      router.push("/");
      return;
    }

    if (!assistantId) {
      window.alert("Vapi Assistant ID is missing. Please check your environment variables.");
      return;
    }
    if (!publicKey) {
      window.alert("Vapi Public Key is missing. Please check your environment variables.");
      return;
    }
    if (!vapiRef.current) {
      vapiRef.current = new Vapi(publicKey);
    }
    
    setState("initializing");
    setIsCallActive(true);
    hasSavedRef.current = false;

    const userId = await getRealUserId() || MOCK_USER_ID;
    let conversations: any[] = [];
    let memory: any = { profile: { facts: [] } };
    let tasks: any[] = [];
    let reminders: any[] = [];
    let googleEvents: any = { events: [] };
    let googleEmails: any = { emails: [] };
    let notionNotesData: any = { notes: [] };

    try {
      [conversations, memory, tasks, reminders, googleEvents, googleEmails, notionNotesData] = await Promise.all([
        listConversations(userId),
        getMemoryProfile(userId),
        listTasks(userId),
        listReminders(userId),
        listCalendarEvents(userId).catch(() => ({ events: [] })),
        listEmails(userId).catch(() => ({ emails: [] })),
        listNotes(userId, "").catch(() => [])
      ]);
    } catch (err) {
      console.error("Failed to load context for voice:", err);
    }

    const recentSummaries = (conversations || [])
      .slice(0, 5)
      .map((c, i) => `${i + 1}. ${c.summary || c.transcript.slice(0, 120)}`)
      .join("\n");

    const memoryFacts = (memory?.profile?.facts || []).slice(0, 8).map((f: string, i: number) => `${i + 1}. ${f}`).join("\n");
    const activeTasks = (tasks || []).filter(t => t.status !== 'done').map(t => `- ${t.title}`).join('\n');

    const calendarEvents = (googleEvents?.events || []).map((e: any) => `- ${e.summary} at ${new Date(e.start.dateTime || e.start.date).toLocaleString()}`).join('\n');
    const recentEmails = (googleEmails?.emails || []).map((m: any) => `- FROM: ${m.from || 'Unknown'} | SUBJECT: ${m.subject}`).join('\n');
    const recentNotes = (notionNotesData?.notes || []).slice(0, 5).map((n: any) => `- [${n.id}] ${n.title}`).join("\n");

    const istNow = await getInternetISTTime();
    const currentDateIST = formatIST(istNow);

    const systemContext = `Current Date & Time (IST): ${currentDateIST}
    
Recent conversation summaries:\n${recentSummaries || 'None'}\n\nTop memory facts:\n${memoryFacts || 'None'}\n

Google Calendar (Upcoming Events):
${calendarEvents || 'No upcoming events found.'}

Gmail (Recent Threads):
${recentEmails || 'No recent emails found.'}

Notion (Recent Notes):
${recentNotes || 'No recent notes found.'}

Active Internal Tasks:
${activeTasks || 'None currently.'}

CRITICAL INSTRUCTIONS FOR YOU (THE ASSISTANT):
1. You are natively integrated with Google Workspace (Calendar, Drive, Gmail). You CAN read and schedule meetings, search documents, and read/draft emails.
2. If the user asks about their schedule or emails, use the provided context above.
3. NEVER say you are a text-based AI. You are Ring, their proactive assistant.
4. If asked to schedule a meeting, use 'schedule_google_meeting'.
5. If asked to find information in their documents, use 'search_google_drive'.
6. If asked to reply to an email, use 'draft_gmail_reply'.
7. Keep replies concise and direct, maintaining the persona of a high-end digital soulmate.
    8. VERY IMPORTANT: When scheduling meetings, you MUST use 'schedule_google_meeting' and provide 'start_time' and 'end_time' in strict ISO-8601 format WITH the correct timezone offset (e.g., '2024-04-17T14:30:00+05:30' for IST). If the user gives a duration (e.g., 'half an hour'), calculate the end_time accordingly based on the current IST time provided above. Always confirm the scheduled time back to the user clearly.`;

    // Optimized: Truncate large context to prevent Vapi start() crashes
    const truncate = (str: string, max: number) =>
      (str && str.length > max) ? str.substring(0, max) + "... [truncated]" : (str || "None.");

    const safeSystemContext = `
Current Date & Time (IST): ${currentDateIST}

Google Calendar (Upcoming):
${truncate(calendarEvents, 400)}

Notion (Recent Notes - Use these exact IDs to update/delete):
${truncate(recentNotes, 400)}

CRITICAL INSTRUCTIONS FOR YOU (THE ASSISTANT):
1. You are Ring, a proactive digital assistant natively integrated with Google Workspace and Notion.
2. If asked to schedule a meeting, use phrases like "Scheduling your [Title] for [Time] now."
3. This verbal confirmation will trigger the backend scheduling system automatically.
4. NOTION CRUD OPERATIONS:
   - READ: If the user asks what's in a note, use 'read_notion_note'.
   - SUMMARIZE: If the user asks to summarize a note or get a quick overview, use 'summarize_notion_note' (args: note_id). Do NOT use read_notion_note for summarization.
   - CREATE: If the user asks to create a new note, use 'create_notion_note' (args: title, content).
   - UPDATE TITLE: If the user asks to RENAME a note or change the TITLE, use 'update_notion_note' and provide the 'title' argument.
   - APPEND CONTENT: If the user asks to "add a line", "add text", or "put this in the note", use 'update_notion_note' and provide the 'content' argument with EXACTLY the raw text to add. Do not include words like "add line" in the content.
   - REMOVE CONTENT: If the user asks to remove specific text, use 'update_notion_note' and provide the 'remove_content' argument.
   - DELETE: Use 'delete_notion_note' (args: note_id) to archive an entire note.
5. DO NOT explain what you are doing. Just say "Done." or "I've added that to your notes." while triggering the tool.
6. Keep replies concise and maintain a high-end digital soulmate persona.`;

    try {
      console.log(`🛑 [VAPI] Starting call for assistant: ${assistantId}`);
      const callConfig = {
        variableValues: {
          user_id: userId,
          system_context: safeSystemContext
        },
        metadata: {
          user_id: userId
        }
      };

      await vapiRef.current.start(assistantId, callConfig as any);
    } catch (err: any) {
      if (!err.message?.includes("ejection") && !err.message?.includes("already started")) {
        console.error("🛑 [VAPI START ERROR]", err);
        window.alert(`Failed to start voice assistant: ${err.message || "Unknown error"}`);
        setIsCallActive(false);
        setState("idle");
      }
    }
  };

  const stopCall = async () => {
    if (!vapiRef.current) return;
    await vapiRef.current.stop();
    await handleCallEnd();
  };

  return (
    <div className="flex flex-col items-center gap-20 w-full">
      <div className="relative w-40 h-40 md:w-48 md:h-48 flex items-center justify-center">
        <button
          onClick={state === "idle" ? startCall : stopCall}
          className="relative w-full h-full flex items-center justify-center group outline-none z-10"
          aria-label="Ring voice call"
          disabled={state === "initializing"}
        >
          {/* Doppler Effect Layers - Trigger only when AI speaks */}
          {state === "speaking" && (
            <>
              <div className="absolute inset-0 rounded-full bg-ringaccent/20 animate-ping duration-[2000ms]" />
              <div className="absolute inset-4 rounded-full bg-ringaccent/30 animate-ping duration-[2500ms]" />
              <div className="absolute inset-8 rounded-full bg-ringaccent/40 animate-ping duration-[3000ms]" />
            </>
          )}

          {/* Concentric Circle Shapes using Divs */}
          <div className={`relative w-full h-full flex items-center justify-center transition-transform duration-700 ${isCallActive ? 'scale-110' : 'group-hover:scale-105'}`}>
            <div className="relative w-full h-full flex items-center justify-center">
              {/* Ring 1 (Outer) */}
              <div className={`absolute inset-0 rounded-full border-[3px] border-ringaccent/20 ${state === "speaking" ? "animate-doppler" : ""}`} style={{ animationDelay: '0.5s' }} />
              {/* Ring 2 */}
              <div className={`absolute inset-4 rounded-full border-[3px] border-ringaccent/40 ${state === "speaking" ? "animate-doppler" : ""}`} style={{ animationDelay: '0.4s' }} />
              {/* Ring 3 */}
              <div className={`absolute inset-8 rounded-full border-[3px] border-ringaccent/60 ${state === "speaking" ? "animate-doppler" : ""}`} style={{ animationDelay: '0.3s' }} />
              {/* Ring 4 */}
              <div className={`absolute inset-12 rounded-full border-[3px] border-ringaccent/80 ${state === "speaking" ? "animate-doppler" : ""}`} style={{ animationDelay: '0.2s' }} />
              {/* Ring 5 (Inner) */}
              <div className={`absolute inset-16 rounded-full border-[3px] border-ringaccent ${state === "speaking" ? "animate-doppler" : ""}`} style={{ animationDelay: '0.1s' }} />

              {/* Center Core */}
              <div className={`w-8 h-8 rounded-full bg-ringaccent relative z-10 ${(isCallActive && state !== "initializing") ? "animate-pulse" : (state === "initializing" ? "animate-spin" : "")}`} />
            </div>
          </div>
        </button>

        {/* Floating Stop Button */}
        <AnimatePresence mode="wait">
          {isCallActive && (
            <motion.button
              key="stop-button"
              initial={{ opacity: 0, scale: 0.8, y: 0, x: "-50%" }}
              animate={{ opacity: 1, scale: 1, y: 40, x: "-50%" }}
              exit={{ opacity: 0, scale: 0.8, y: 0, x: "-50%" }}
              transition={{ duration: 0.2 }}
              onClick={stopCall}
              className="absolute bottom-0 left-1/2 flex items-center justify-center w-14 h-14 bg-red-500 hover:bg-red-600 text-white rounded-full shadow-[0_0_30px_rgba(239,68,68,0.5)] z-30 active:scale-90"
              title="Stop Assistant"
            >
              <Square className="w-6 h-6 fill-white" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {isCallActive && (
          <motion.div
            key="transcript-card"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="w-full max-w-[440px] rounded-[32px] bg-ringcard/80 backdrop-blur-xl border border-white/5 p-8 shadow-[0_20px_50px_rgba(0,0,0,0.5)] z-10"
          >
            <div className="flex items-center gap-3 mb-6">
              <div className="flex gap-1">
                <div className="w-1 h-3 bg-ringaccent animate-bounce" style={{ animationDelay: '0s' }} />
                <div className="w-1 h-3 bg-ringaccent animate-bounce" style={{ animationDelay: '0.2s' }} />
                <div className="w-1 h-3 bg-ringaccent animate-bounce" style={{ animationDelay: '0.4s' }} />
              </div>
              <p className="text-xs font-bold text-zinc-500 uppercase tracking-[0.2em]">{state}</p>
            </div>
            <div ref={transcriptContainerRef} className="max-h-64 overflow-hidden whitespace-pre-wrap text-[16px] leading-relaxed text-zinc-100 font-serif italic pr-4">
              <style>{`
              @keyframes wordFadeIn {
                from { opacity: 0; transform: translateY(4px); filter: blur(4px); }
                to { opacity: 1; transform: translateY(0); filter: blur(0); }
              }
              .animate-word {
                animation: wordFadeIn 0.4s ease-out forwards;
              }
            `}</style>
              {transcript ? (
                <div className="space-y-6">
                  {transcript.split(/[.!?]+\s/).filter(s => s.trim()).map((sentence, sIdx, sentences) => {
                    const isLast = sIdx === sentences.length - 1;
                    return (
                      <p key={sIdx} className={`transition-all duration-700 ${!isLast ? 'opacity-20 blur-[2px] scale-95' : 'opacity-100 blur-0 scale-100'}`}>
                        {sentence.split(' ').map((word, wIdx) => (
                          <span
                            key={wIdx}
                            className="inline-block mr-1.5 animate-word"
                            style={{ animationDelay: `${wIdx * 0.04}s` }}
                          >
                            {word}
                          </span>
                        ))}
                        {sIdx < sentences.length - 1 && "."}
                      </p>
                    );
                  })}
                </div>
              ) : state === "initializing" ? (
                <div className="flex items-center gap-3 text-ringaccent italic">
                  <div className="w-4 h-4 border-2 border-ringaccent border-t-transparent rounded-full animate-spin" />
                  Connecting to Ring systems...
                </div>
              ) : (
                <div className="flex items-center gap-3 text-zinc-500 italic opacity-50">
                  <div className="w-1.5 h-1.5 rounded-full bg-zinc-600 animate-pulse" />
                  Speak freely, I'm listening...
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

