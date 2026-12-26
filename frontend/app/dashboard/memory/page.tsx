"use client";

import { useCallback, useEffect, useState } from "react";
import { MemoryGraph } from "@/components/MemoryGraph";
import { getMemoryProfile, listMemoryNodes, listTasks } from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";
import { MOCK_TASKS } from "@/lib/demoData";

function ensureString(item: any): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const val = item.name || item.title || item.text || item.value;
    if (typeof val === "string") return val;
    return JSON.stringify(item);
  }
  return String(item);
}

export default function MemoryPage() {
  const [memory, setMemory] = useState<any>({ profile: {} });
  const [typedNodes, setTypedNodes] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showGraph, setShowGraph] = useState(false);

  const loadAll = useCallback(async () => {
    if (await isDemoUser()) {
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
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading memory…</div>;
  }

  const facts = memory.profile?.facts || [];
  const preferences = memory.profile?.preferences || [];
  const topics = memory.profile?.recurring_topics || memory.profile?.topics || [];
  const people = memory.profile?.people || [];

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-8 space-y-6 font-sans">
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

      {showGraph && (
        <MemoryGraph
          profile={memory.profile ?? {}}
          tasks={tasks}
          typedNodes={typedNodes}
          onUpdate={loadAll}
          onDelete={loadAll}
        />
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-white">Facts</h2>
            <span className="text-xs text-zinc-400">{facts.length}</span>
          </div>
          {facts.length > 0 ? (
            <ul className="space-y-2 text-sm text-zinc-300">
              {facts.map((fact: any, i: number) => (
                <li key={i} className="rounded-lg bg-zinc-950/60 px-3 py-2">
                  {ensureString(fact)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">No facts saved yet.</p>
          )}
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-white">Preferences</h2>
            <span className="text-xs text-zinc-400">{preferences.length}</span>
          </div>
          {preferences.length > 0 ? (
            <ul className="space-y-2 text-sm text-zinc-300">
              {preferences.map((pref: any, i: number) => (
                <li key={i} className="rounded-lg bg-zinc-950/60 px-3 py-2">
                  {ensureString(pref)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">No preferences saved yet.</p>
          )}
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-white">Topics</h2>
            <span className="text-xs text-zinc-400">{topics.length}</span>
          </div>
          {topics.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {topics.map((topic: any, i: number) => (
                <span
                  key={i}
                  className="rounded-lg border border-zinc-700 bg-zinc-950/60 px-3 py-1.5 text-xs text-zinc-200"
                >
                  {ensureString(topic)}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No topics saved yet.</p>
          )}
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-white">People</h2>
            <span className="text-xs text-zinc-400">{people.length}</span>
          </div>
          {people.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {people.map((person: any, i: number) => (
                <span
                  key={i}
                  className="rounded-lg border border-zinc-700 bg-zinc-950/60 px-3 py-1.5 text-xs text-zinc-200"
                >
                  {ensureString(person)}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No people saved yet.</p>
          )}
        </section>
      </div>
    </div>
  );
}
