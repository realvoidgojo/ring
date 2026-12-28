"use client";

import { useCallback, useEffect, useState } from "react";
import { MemoryGraph } from "@/components/MemoryGraph";
import {
  correctMemoryProfileItem,
  deleteMemoryNode,
  deleteMemoryProfileItem,
  getMemoryProfile,
  listMemoryNodes,
  listTasks,
  updateMemoryNode,
} from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";

type MemoryCategory = "facts" | "preferences" | "topics" | "people";

type ProvenanceEntry = {
  id: string;
  node_id?: string | null;
  category: string;
  text: string;
  source: string;
  created_at?: string | null;
  updated_at?: string | null;
};

function ensureString(item: any): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const val = item.name || item.title || item.text || item.value;
    if (typeof val === "string") return val;
    return JSON.stringify(item);
  }
  return String(item);
}

function sourceLabel(source?: string): string {
  if (source === "explicit" || source === "explicit_node") return "Explicit";
  if (source === "user_corrected") return "Corrected";
  if (source === "repeated_statement") return "Repeated";
  return "Inferred";
}

function formatDate(ts?: string | null): string {
  if (!ts) return "";
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString();
}

export default function MemoryPage() {
  const [memory, setMemory] = useState<any>({ profile: {} });
  const [typedNodes, setTypedNodes] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [demo, setDemo] = useState(false);
  const [showGraph, setShowGraph] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");

  const loadAll = useCallback(async () => {
    if (await isDemoUser()) {
      setDemo(true);
      setMemory({
        profile: {
          facts: ["Lives in San Francisco", "Software Engineer at TechCorp", "Coffee enthusiast"],
          preferences: ["Prefers dark mode", "Early riser", "Likes minimalist design"],
          recurring_topics: ["Machine Learning", "Remote Work", "Health & Fitness"],
          people: ["Sarah (Manager)", "James (Colleague)", "Emma (Friend)"],
        },
      });
      setTypedNodes([]);
      setTasks(MOCK_TASKS);
      setLoading(false);
      return;
    }

    setDemo(false);
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      const [memoryData, tasksData, nodesData] = await Promise.all([
        getMemoryProfile(userId),
        listTasks(userId),
        listMemoryNodes(userId),
      ]);
      setMemory(memoryData);
      setTasks(tasksData);
      setTypedNodes(nodesData);
    } catch (err) {
      console.error(err);
      setActionError("Could not load memory profile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const provenanceList: ProvenanceEntry[] = Array.isArray(memory.profile?.provenance)
    ? memory.profile.provenance
    : [];

  const itemsFor = (category: MemoryCategory): ProvenanceEntry[] => {
    const matched = provenanceList.filter((item) => item.category === category);
    if (matched.length > 0) return matched;
    const rawList =
      category === "topics"
        ? memory.profile?.recurring_topics || memory.profile?.topics || []
        : memory.profile?.[category] || [];
    return rawList.map((entry: any, index: number) => ({
      id: `${category}:${index}`,
      node_id: null,
      category,
      text: ensureString(entry),
      source: demo ? "explicit" : "inferred_profile",
    }));
  };

  const handleSaveEdit = async (item: ProvenanceEntry, category: MemoryCategory) => {
    const trimmed = editingValue.trim();
    if (!trimmed || trimmed === item.text) {
      setEditingKey(null);
      return;
    }
    setSaving(true);
    setActionError("");
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      if (item.node_id) {
        await updateMemoryNode(userId, item.node_id, { summary: trimmed, payload: {} });
      } else {
        await correctMemoryProfileItem({ category, old_text: item.text, new_text: trimmed });
      }
      setEditingKey(null);
      await loadAll();
    } catch (err: any) {
      setActionError(err?.message || "Could not update memory item.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (item: ProvenanceEntry, category: MemoryCategory) => {
    setSaving(true);
    setActionError("");
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      if (item.node_id) {
        await deleteMemoryNode(userId, item.node_id);
      } else {
        await deleteMemoryProfileItem(category, item.text);
      }
      if (editingKey === `${category}:${item.id}`) setEditingKey(null);
      await loadAll();
    } catch (err: any) {
      setActionError(err?.message || "Could not delete memory item.");
    } finally {
      setSaving(false);
    }
  };

  const renderSection = (title: string, category: MemoryCategory, emptyLabel: string) => {
    const entries = itemsFor(category);
    return (
      <section className="min-w-0">
        <div className="flex items-baseline gap-2 pb-2">
          <h2 className="text-base font-medium text-white">{title}</h2>
          <span className="text-xs text-zinc-400">{entries.length}</span>
        </div>
        {entries.length > 0 ? (
          <ul className="ring-scroll max-h-72 divide-y divide-zinc-800 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 text-sm text-zinc-300">
            {entries.map((item) => {
              const rowKey = `${category}:${item.id}`;
              const isEditing = editingKey === rowKey;
              const dateText = formatDate(item.updated_at || item.created_at);
              return (
                <li
                  key={rowKey}
                  className="py-3"
                >
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Edit memory in ${title}`}
                        value={editingValue}
                        onChange={(e) => setEditingValue(e.target.value)}
                        disabled={saving}
                        className="flex-1 min-w-[160px] rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-sm text-white focus:border-zinc-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveEdit(item, category)}
                        className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-zinc-200 disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setEditingKey(null)}
                        className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
                      <p className="col-span-2 text-zinc-200 [overflow-wrap:anywhere] sm:col-span-1">{item.text}</p>
                      <div className="col-start-1 row-start-2 flex flex-wrap items-center gap-x-2 text-xs text-zinc-400">
                        <span>{sourceLabel(item.source)}</span>
                        {dateText && <span>{dateText}</span>}
                      </div>
                      {!demo && (
                        <div className="col-start-2 row-start-2 flex items-center gap-1.5 sm:row-span-2 sm:row-start-1">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setEditingKey(rowKey);
                              setEditingValue(item.text);
                            }}
                            className="rounded px-2 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-zinc-200"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDeleteItem(item, category)}
                            className="rounded px-2 py-1.5 text-sm text-zinc-300 hover:bg-red-950/60 hover:text-red-300"
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-zinc-400">{emptyLabel}</p>
        )}
      </section>
    );
  };

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading memory…</div>;
  }

  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-8 space-y-6 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Memory</h1>
        <button
          type="button"
          onClick={() => setShowGraph((v) => !v)}
          className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors duration-150"
        >
          {showGraph ? "Hide graph" : "Show graph"}
        </button>
      </div>

      {actionError && (
        <div className="rounded-xl border border-red-900/60 bg-red-950/40 px-4 py-2.5 text-xs text-red-200">
          {actionError}
        </div>
      )}

      {showGraph && (
        <MemoryGraph
          profile={memory.profile ?? {}}
          tasks={tasks}
          typedNodes={typedNodes}
          onUpdate={loadAll}
          onDelete={loadAll}
        />
      )}

      <div className="space-y-6">
        {renderSection("Facts", "facts", "No facts saved yet.")}
        {renderSection("Preferences", "preferences", "No preferences saved yet.")}
        {renderSection("Topics", "topics", "No topics saved yet.")}
        {renderSection("People", "people", "No people saved yet.")}
      </div>
    </div>
  );
}
