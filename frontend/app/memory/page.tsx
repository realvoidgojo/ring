"use client";

import { useEffect, useState } from "react";
import { MemoryGraph } from "@/components/MemoryGraph";
import { getMemoryProfile } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";

export default function MemoryPage() {
  const [memory, setMemory] = useState<any>({ profile: {} });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const userId = await getRealUserId() || MOCK_USER_ID;
      
      if (await isDemoUser()) {
        setMemory({ profile: { demo: "This is a demo memory profile." } });
        setLoading(false);
        return;
      }

      try {
        const data = await getMemoryProfile(userId);
        setMemory(data);
      } catch (err) {
        console.error("Failed to load memory profile:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  if (loading) return <div className="p-8 text-zinc-500">Loading memory profile...</div>;

  return (
    <div className="space-y-6 max-w-6xl mx-auto p-4 md:p-8">
      <header className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-white">Memory Profile</h1>
        <p className="text-zinc-500 text-sm">Insights and context learned from your interactions.</p>
      </header>
      <MemoryGraph profile={memory.profile ?? {}} />
    </div>
  );
}

