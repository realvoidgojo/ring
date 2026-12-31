"use client";

import { useEffect, useState } from "react";
import { Chrome } from "lucide-react";

export function GoogleSignIn() {
  const [isLoading, setIsLoading] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/config", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) {
          setEnabled(Boolean(data?.google_login_enabled));
          setChecked(true);
        }
      })
      .catch(() => {
        if (!cancelled) setChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = async () => {
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login/google", { credentials: "include" });
      if (!res.ok) throw new Error("Login unavailable");
      const data = await res.json();
      if (!data?.url) throw new Error("Missing OAuth URL");
      window.location.assign(data.url);
    } catch {
      setError("Could not start Google sign-in. Check backend configuration.");
      setIsLoading(false);
    }
  };

  if (checked && !enabled) {
    return (
      <p className="text-xs text-zinc-400">
        <span className="sm:hidden">Sign-in offline. Try the demo below.</span>
        <span className="hidden sm:inline">
          Live Google sign-in requires a configured backend API. Use the interactive demo below.
        </span>
      </p>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        onClick={handleLogin}
        disabled={!checked || isLoading || !enabled}
        className="flex items-center gap-3 px-8 py-4 bg-white text-black rounded-full font-bold hover:bg-zinc-200 transition-all active:scale-95 disabled:opacity-50"
      >
        <Chrome className="w-5 h-5" />
        {isLoading ? "Connecting..." : "Continue with Google"}
      </button>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
