"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { postAuthenticated } from "@/lib/api";

export default function Connect() {
  const params = useParams<{ provider: string }>();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(location.search);
    const state = query.get("state");
    const code = query.get("code");
    history.replaceState(null, "", location.pathname);
    if (!code || !state || !["google", "notion"].includes(params.provider)) {
      setFailed(true);
      return;
    }
    postAuthenticated("/api/auth/" + params.provider + "/callback?state=" + encodeURIComponent(state), { code })
      .then(() => location.replace("/dashboard/apps"))
      .catch(() => setFailed(true));
  }, [params.provider]);
  return <main className="p-8 text-zinc-100" role="status">
    {failed ? <>Connection failed. <Link className="underline" href="/dashboard/apps">Return to My Apps</Link></> : "Connecting…"}
  </main>;
}
