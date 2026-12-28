"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Assistant } from "@/components/Assistant";
import type { Line } from "@/components/ToolCards";
import { formatToolContext } from "@/lib/voice";
import { getConversation } from "@/lib/api";
import { MOCK_CONVERSATIONS, MOCK_TASKS } from "@/lib/demoData";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";

function transcriptToLines(transcript: string): Line[] {
  const parsed: Line[] = [];
  for (const rawLine of transcript.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("You:")) {
      parsed.push({ who: "You", text: line.slice(4).trim() });
    } else if (line.startsWith("Ring:")) {
      parsed.push({ who: "Ring", text: line.slice(5).trim() });
    } else if (parsed.length > 0 && parsed[parsed.length - 1].text !== undefined) {
      parsed[parsed.length - 1].text += `\n${line}`;
    } else {
      parsed.push({ who: "Ring", text: line });
    }
  }
  return parsed;
}

export default function ConversationThreadPage() {
  const params = useParams();
  const id = params.id as string;
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      if (!id) return;
      setLoading(true);
      setError("");
      try {
        if (await isDemoUser()) {
          const match = MOCK_CONVERSATIONS.find((c) => c.id === id) || MOCK_CONVERSATIONS[0];
          if (active) {
            setData({
              conversation: match,
              extracted_tasks: MOCK_TASKS.slice(0, 1),
              extracted_reminders: [],
              extracted_memory_nodes: [],
            });
          }
          return;
        }
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const details = await getConversation(userId, id);
        if (active) setData(details);
      } catch {
        if (active) setError("Could not load this conversation.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-zinc-400">
        Loading chat…
      </div>
    );
  }

  if (error || !data?.conversation) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-zinc-300">{error || "Conversation not found."}</p>
        <Link
          href="/dashboard"
          className="rounded-lg bg-zinc-800 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-700"
        >
          Start a new chat
        </Link>
      </div>
    );
  }

  const conv = data.conversation;
  const savedMessages: Line[] =
    Array.isArray(conv.messages) && conv.messages.length > 0
      ? conv.messages
      : transcriptToLines(conv.transcript || "");

  const dialogueHistory = savedMessages
    .map((m) => {
      if ((m.who === "You" || m.who === "Ring") && m.text) return `${m.who}: ${m.text}`;
      if (m.result) return formatToolContext(m.result.action, m.result.data);
      return "";
    })
    .filter(Boolean);

  const activeAction = data.active_action;
  const restoredProposal =
    activeAction &&
    (activeAction.status === "awaiting_confirmation" || activeAction.status === "failed")
      ? {
          action_id: activeAction.id,
          action: activeAction.action,
          args: activeAction.args || {},
          missing_fields: activeAction.missing_fields || [],
          citations: activeAction.citations || [],
          target: activeAction.target || undefined,
          error: activeAction.error || undefined,
        }
      : undefined;

  return (
    <Assistant
      initialConversationId={conv.id}
      initialSources={data.sources}
      initialProposal={restoredProposal}
      initialLines={savedMessages}
      initialDialogue={dialogueHistory}
      initialSummary={conv.summary || "Chat"}
      initialIndexStatus={data.indexing_status || conv.index_status}
      initialIndexError={data.ai_error_type || conv.index_error}
      initialPersonaStatus={data.persona_status || conv.persona_status}
      extractedSummary={{
        tasks: data.extracted_tasks || [],
        reminders: data.extracted_reminders || [],
        memories: data.extracted_memory_nodes || [],
      }}
    />
  );
}
