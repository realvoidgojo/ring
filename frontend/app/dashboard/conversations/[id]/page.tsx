"use client";

import { useEffect, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { getConversation } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";
import { motion } from "framer-motion";
import { ArrowLeft, GitCommit, User, Calendar, Brain, CheckSquare, Bell, Hash, Lightbulb } from "lucide-react";
import Link from "next/link";

function getNodeIcon(type: string) {
  switch (type?.toUpperCase()) {
    case "PERSON": return <User className="w-4 h-4" />;
    case "EVENT": return <Calendar className="w-4 h-4" />;
    case "PREFERENCE": return <Hash className="w-4 h-4" />;
    case "COMMITMENT": return <CheckSquare className="w-4 h-4" />;
    case "TOPIC": return <Brain className="w-4 h-4" />;
    case "DECISION": return <Lightbulb className="w-4 h-4" />;
    default: return <GitCommit className="w-4 h-4" />;
  }
}

export default function ConversationDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      if (!id) return;
      const userId = await getRealUserId() || MOCK_USER_ID;
      
      try {
        if (await isDemoUser()) {
          // Mock data for demo
          setData({
            conversation: { id, summary: "Discussed project launch and new ideas", transcript: "We talked about the launch. Need to finalize design by Friday." },
            extracted_tasks: [{ id: "1", title: "Finalize design", status: "pending" }],
            extracted_reminders: [],
            extracted_memory_nodes: [
              { id: "m1", node_type: "TOPIC", text: "Project Launch" },
              { id: "m2", node_type: "DECISION", text: "Launch on Friday" }
            ]
          });
          setLoading(false);
          return;
        }

        const details = await getConversation(userId, id);
        setData(details);
      } catch (err) {
        console.error("Failed to load conversation", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id]);

  if (loading) {
    return <div className="p-8 text-zinc-500 animate-pulse">Loading neural map...</div>;
  }

  if (!data) {
    return <div className="p-8 text-red-500">Failed to load conversation.</div>;
  }

  const tasks = data.extracted_tasks || [];
  const reminders = data.extracted_reminders || [];
  const memories = data.extracted_memory_nodes || [];

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-8 font-sans">
      <Link href="/dashboard" className="inline-flex items-center gap-2 text-zinc-500 hover:text-white transition-colors">
        <ArrowLeft className="w-4 h-4" />
        <span className="text-sm font-bold tracking-widest uppercase">Back</span>
      </Link>

      <header className="space-y-4">
        <h1 className="text-3xl md:text-5xl font-bold tracking-tighter text-white">
          {data.conversation.summary || "Conversation Map"}
        </h1>
        <p className="text-zinc-400 text-sm max-w-3xl leading-relaxed">
          {data.conversation.transcript}
        </p>
      </header>

      <div className="mt-16 relative py-20 overflow-x-auto">
        <div className="min-w-[800px] flex flex-col items-center relative">
          
          {/* Center Node */}
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 200, damping: 20 }}
            className="z-10 bg-ringaccent text-black px-6 py-3 rounded-2xl shadow-[0_0_40px_rgba(0,178,156,0.4)] font-bold tracking-tighter mb-16"
          >
            Conversation Root
          </motion.div>

          <div className="flex w-full justify-around items-start gap-8 px-4">
            {/* Actions Branch */}
            <div className="flex flex-col items-center gap-6 relative flex-1">
              <motion.div 
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="bg-white/10 text-white px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-widest border border-white/20"
              >
                Action Items
              </motion.div>
              
              <div className="flex flex-col gap-4 w-full mt-4">
                {tasks.map((task: any, i: number) => (
                  <motion.div
                    key={task.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.3 + (i * 0.1) }}
                    className="bg-ringcard border border-ringborder/50 p-4 rounded-2xl flex items-start gap-3 w-full hover:border-ringaccent/50 transition-colors"
                  >
                    <CheckSquare className="w-5 h-5 text-ringaccent shrink-0" />
                    <span className="text-sm text-zinc-300">{task.title}</span>
                  </motion.div>
                ))}
                {reminders.map((rem: any, i: number) => (
                  <motion.div
                    key={rem.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.4 + (i * 0.1) }}
                    className="bg-ringcard border border-ringborder/50 p-4 rounded-2xl flex items-start gap-3 w-full hover:border-yellow-500/50 transition-colors"
                  >
                    <Bell className="w-5 h-5 text-yellow-500 shrink-0" />
                    <span className="text-sm text-zinc-300">{rem.title}</span>
                  </motion.div>
                ))}
                {tasks.length === 0 && reminders.length === 0 && (
                  <div className="text-zinc-600 text-xs text-center italic">No actions extracted.</div>
                )}
              </div>
            </div>

            {/* Knowledge Branch */}
            <div className="flex flex-col items-center gap-6 relative flex-1">
              <motion.div 
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="bg-white/10 text-white px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-widest border border-white/20"
              >
                Data Learned
              </motion.div>

              <div className="flex flex-col gap-4 w-full mt-4">
                {memories.map((node: any, i: number) => (
                  <motion.div
                    key={node.id}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.3 + (i * 0.1) }}
                    className="bg-ringcard border border-ringborder/50 p-4 rounded-2xl flex items-start gap-3 w-full hover:border-purple-500/50 transition-colors"
                  >
                    <div className="text-purple-400 shrink-0 mt-0.5">
                      {getNodeIcon(node.node_type)}
                    </div>
                    <div>
                      <div className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest mb-1">{node.node_type}</div>
                      <div className="text-sm text-zinc-300 leading-snug">{node.text}</div>
                    </div>
                  </motion.div>
                ))}
                {memories.length === 0 && (
                  <div className="text-zinc-600 text-xs text-center italic">No neural nodes extracted.</div>
                )}
              </div>
            </div>
          </div>
          
          {/* Connecting SVG Lines (Background) */}
          <svg 
            className="absolute inset-0 w-full h-full pointer-events-none -z-10" 
            viewBox="0 0 100 200"
            preserveAspectRatio="none"
            style={{ filter: "drop-shadow(0 0 8px rgba(0,178,156,0.3))" }}
          >
            <motion.path 
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 0.2 }}
              transition={{ duration: 1, delay: 0.1 }}
              d="M 50 60 L 25 180" stroke="#00b29c" strokeWidth="1" fill="none" 
            />
            <motion.path 
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 0.2 }}
              transition={{ duration: 1, delay: 0.1 }}
              d="M 50 60 L 75 180" stroke="#00b29c" strokeWidth="1" fill="none" 
            />
          </svg>
        </div>
      </div>
    </div>
  );
}
