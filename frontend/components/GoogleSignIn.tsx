"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { Chrome } from "lucide-react";

export function GoogleSignIn() {
  const [isLoading, setIsLoading] = useState(false);

  const handleLogin = async () => {
    setIsLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          scopes: 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/drive.readonly',
          redirectTo: `${window.location.origin}/dashboard/apps`,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          }
        }
      });
      
      if (error) throw error;
      
    } catch (error) {
      console.error("Failed to sign in with Google via Supabase:", error);
      setIsLoading(false);
    }
  };

  return (
    <button
      onClick={handleLogin}
      disabled={isLoading}
      className="flex items-center gap-3 px-8 py-4 bg-white text-black rounded-full font-bold hover:bg-zinc-200 transition-all active:scale-95 disabled:opacity-50"
    >
      <Chrome className="w-5 h-5" />
      {isLoading ? "Connecting..." : "Continue with Google"}
    </button>
  );
}
