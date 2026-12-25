"use client";

import { useState } from "react";
import { updateProfile } from "@/lib/api";

interface OnboardingModalProps {
  isOpen: boolean;
  onComplete: (name: string) => void;
}

export function OnboardingModal({ isOpen, onComplete }: OnboardingModalProps) {
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setLoading(true);
    setError("");
    try {
      await updateProfile(name.trim());
      onComplete(name.trim());
    } catch {
      setError("Could not save name. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold text-white">Welcome to Ring</h2>
          <p className="text-sm text-zinc-400">Enter your display name to continue.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="onboarding-name" className="block text-xs font-medium text-zinc-300">
              Name
            </label>
            <input
              id="onboarding-name"
              autoFocus
              type="text"
              placeholder="Alex"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-red-400">{error}</p>}

          <button
            type="submit"
            disabled={loading || !name.trim()}
            className="w-full rounded-xl bg-ringaccent py-3 text-sm font-semibold text-black hover:opacity-90 transition-opacity duration-150 disabled:opacity-50"
          >
            {loading ? "Saving…" : "Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}
