"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getApiBaseUrl, setSession } from "@/lib/auth";

export default function AuthCallbackPage() {
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const query = new URLSearchParams(window.location.search);
    const code = query.get("code");
    const state = query.get("state");
    window.history.replaceState(null, "", window.location.pathname);

    if (!code || !state) {
      setFailed(true);
      return;
    }

    fetch(
      `${getApiBaseUrl()}/api/auth/login/google/callback?state=${encodeURIComponent(state)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error("Sign-in failed");
        return res.json();
      })
      .then((data) => {
        if (!data?.access_token || !data?.user?.id) {
          throw new Error("Invalid session payload");
        }
        setSession(data.access_token, data.user);
        window.location.replace("/dashboard");
      })
      .catch(() => {
        setFailed(true);
      });
  }, []);

  return (
    <main className="min-h-screen bg-[#090909] p-8 text-zinc-100 flex items-center justify-center" role="status">
      {failed ? (
        <p>
          Google sign-in failed.{" "}
          <Link className="underline text-ringaccent" href="/login">
            Return to login
          </Link>
        </p>
      ) : (
        <p>Signing you in with Google…</p>
      )}
    </main>
  );
}
