"use client";

import { useEffect, useRef, useState } from "react";
import { updateProfile } from "@/lib/api";
import { Sauron } from "./Sauron";

interface OnboardingModalProps {
  initialName: string;
  onComplete: (name: string, startTour: boolean) => void;
}

export function OnboardingModal({ initialName, onComplete }: OnboardingModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initialName);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading || !name.trim()) return;
    const button = (e.nativeEvent as SubmitEvent).submitter;
    const startTour = button?.getAttribute("value") !== "skip";
    setLoading(true);
    setError("");
    try {
      await updateProfile(name.trim());
      onComplete(name.trim(), startTour);
    } catch {
      setError("Could not save your name. Please try again.");
      setLoading(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="welcome-title"
      onCancel={(e) => e.preventDefault()}
      className="m-auto max-h-[94dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-3xl border border-zinc-800 bg-[#161618] p-6 text-center text-white backdrop:bg-black/75"
    >
      <Sauron pose="bow" className="mx-auto w-[min(10rem,24dvh)]" />
      <h2 id="welcome-title" className="mt-4 text-2xl font-bold tracking-tight">Welcome to Ring</h2>
      <p className="mt-2 text-sm leading-relaxed text-zinc-300">
        I’m Sauron, Keeper of Memory. Once I ruled armies. Now I’m at your service.
      </p>
      <form onSubmit={save} className="mt-6 text-left">
        <label htmlFor="onboarding-name" className="text-sm font-medium">What should I call you?</label>
        <input
          id="onboarding-name"
          type="text"
          autoComplete="nickname"
          required
          disabled={loading}
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-base focus:border-ringaccent focus:outline-none"
        />
        {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={loading || !name.trim()}
          className="mt-5 w-full rounded-xl bg-ringaccent py-3 text-sm font-semibold text-black hover:bg-teal-300 disabled:opacity-50"
        >
          {loading ? "Saving…" : "Show me around"}
        </button>
        <button
          type="submit"
          value="skip"
          disabled={loading || !name.trim()}
          className="mt-2 w-full py-2 text-sm text-zinc-400 hover:text-white disabled:opacity-50"
        >
          Skip tour
        </button>
      </form>
    </dialog>
  );
}
