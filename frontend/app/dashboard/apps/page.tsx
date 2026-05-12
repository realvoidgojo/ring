"use client";

import { useEffect, useState } from "react";
import { Calendar, Mail, ChevronRight, Check, AlertCircle } from "lucide-react";
import { getGoogleAuthUrl, getGoogleStatus, updateGoogleSettings, disconnectGoogle, syncTokens, getNotionStatus, getNotionAuthUrl, disconnectNotion } from "@/lib/api";
import { isDemoUser, getRealUserId, MOCK_USER_ID } from "@/lib/user";
import { supabase } from "@/lib/supabase";


export default function AppsPage() {
  const [status, setStatus] = useState<any>(null);
  const [notionStatus, setNotionStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      if (await isDemoUser()) {
        setStatus({ connected: false });
        setLoading(false);
        return;
      }
      try {
        const userId = await getRealUserId() || MOCK_USER_ID;
        
        // --- Sync Google Tokens if available in Supabase Session ---
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.provider_token) {
          console.log("Syncing Google tokens to backend (background)...");
          // Run in background without awaiting to prevent blocking the UI
          syncTokens(userId, session.provider_token, session.provider_refresh_token || undefined)
            .then(() => {
              console.log("Token sync successful");
              // Refresh status after sync to ensure UI is up to date
              return getGoogleStatus(userId);
            })
            .then(data => data && setStatus(data))
            .catch(e => console.error("Failed to sync Google tokens to backend:", e));
        }
        // -----------------------------------------------------------

        const data = await getGoogleStatus(userId);
        setStatus(data);

        const notionData = await getNotionStatus(userId);
        setNotionStatus(notionData);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const handleConnect = async () => {
    if (await isDemoUser()) {
      alert("Please sign in to link your Google Workspace.");
      return;
    }
    try {
      // Use Supabase OAuth to link the account, ensuring tokens are captured in the session
      // This is more reliable in production than the native backend flow.
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          scopes: 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/drive.readonly',
          redirectTo: `${window.location.origin}/dashboard/apps`,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          }
        }
      });
      if (error) throw error;
    } catch (err) {
      console.error("Failed to link Google via Supabase:", err);
      alert("Failed to initiate Google connection");
    }
  };

  const onDisconnect = async () => {
    if (!confirm("Are you sure you want to disconnect Google Workspace?")) return;
    const userId = await getRealUserId() || MOCK_USER_ID;
    await disconnectGoogle(userId);
    setStatus({ connected: false });
  };

  const handleConnectNotion = async () => {
    if (await isDemoUser()) {
      alert("Please sign in to link your Notion workspace.");
      return;
    }
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      const data = await getNotionAuthUrl(userId);
      if (data.url) window.location.href = data.url;
    } catch (err) {
      console.error("Failed to link Notion:", err);
      alert("Failed to initiate Notion connection. Ensure environment variables are set.");
    }
  };

  const onDisconnectNotion = async () => {
    if (!confirm("Are you sure you want to disconnect Notion?")) return;
    const userId = await getRealUserId() || MOCK_USER_ID;
    await disconnectNotion(userId);
    setNotionStatus({ connected: false });
  };

  const toggleSetting = async (key: string) => {
    const newVal = !status[key];
    setStatus({ ...status, [key]: newVal });
    const userId = await getRealUserId() || MOCK_USER_ID;
    await updateGoogleSettings(userId, { [key]: newVal ? 1 : 0 });
  };

  if (loading) return <div className="p-8 text-zinc-500">Loading integrations...</div>;

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-12 font-sans">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-zinc-100">Workspace Integrations</h1>
        <p className="text-zinc-400">Manage how Ring interacts with your Google accounts.</p>
      </header>

      {/* Connection Card */}
      <div className="bg-ringcard border border-ringborder/50 rounded-[32px] p-8 overflow-hidden relative group">
        <div className="absolute top-0 right-0 w-64 h-64 bg-ringaccent/5 blur-3xl -mr-32 -mt-32 pointer-events-none" />
        
        <div className="flex flex-col md:flex-row gap-8 items-center justify-between relative">
          <div className="space-y-4 max-w-lg">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-zinc-900 rounded-2xl border border-white/5">
                <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
                   <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                   <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                   <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
                   <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                </svg>
              </div>
              <div>
                <h2 className="text-xl font-bold text-zinc-100">Google Workspace</h2>
                <p className="text-xs font-bold text-ringaccent uppercase tracking-widest">
                  {status?.connected ? "Securely Connected" : "Not Linked"}
                </p>
              </div>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Enable Ring to access your calendar, files, and emails. We use industry-standard OAuth 2.0 to ensure your data stays private and secure.
            </p>
          </div>

          {!status?.connected ? (
            <button 
              onClick={handleConnect}
              className="px-8 py-3 bg-ringaccent text-black font-bold rounded-2xl hover:scale-105 transition-all active:scale-95"
            >
              Link Account
            </button>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 px-6 py-3 bg-ringaccent/10 text-ringaccent rounded-2xl border border-ringaccent/20">
                <Check className="w-5 h-5" />
                <span className="font-bold">Active</span>
              </div>
              <button 
                onClick={onDisconnect}
                className="text-xs font-bold text-zinc-500 hover:text-red-400 transition-colors uppercase tracking-widest text-center"
              >
                Disconnect
              </button>
            </div>
          )}
        </div>

        {status?.connected && (
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {[
              { key: "enabled_calendar", icon: Calendar, label: "Calendar", desc: "List & Schedule Events" },
              { key: "enabled_mail", icon: Mail, label: "Gmail", desc: "Read & Draft Replies" },
            ].map((srv) => (
              <div key={srv.key} className="p-6 bg-zinc-900/50 rounded-3xl border border-white/5 space-y-4">
                <div className="flex justify-between items-start">
                  <div className="p-2 bg-white/5 rounded-lg">
                    <srv.icon className="w-5 h-5 text-zinc-300" />
                  </div>
                  <button 
                    onClick={() => toggleSetting(srv.key)}
                    className={`w-12 h-6 rounded-full relative transition-all duration-300 ${status[srv.key] ? 'bg-ringaccent' : 'bg-zinc-700'}`}
                  >
                    <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all duration-300 shadow-sm ${status[srv.key] ? 'left-[26px]' : 'left-1'}`} />
                  </button>
                </div>
                <div>
                  <h3 className="font-bold text-zinc-100">{srv.label}</h3>
                  <p className="text-[11px] text-zinc-500 font-medium">{srv.desc}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Notion Connection Card */}
      <div className="bg-ringcard border border-ringborder/50 rounded-[32px] p-8 overflow-hidden relative group">
        <div className="absolute top-0 right-0 w-64 h-64 bg-purple-500/5 blur-3xl -mr-32 -mt-32 pointer-events-none" />
        
        <div className="flex flex-col md:flex-row gap-8 items-center justify-between relative">
          <div className="space-y-4 max-w-lg">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-zinc-900 rounded-2xl border border-white/5">
                <svg viewBox="0 0 24 24" className="w-6 h-6 fill-white">
                  <path d="M4.459 4.208c.746.606 1.026.56 2.428.467l13.015-1.028v.56l-2.896 2.709-.046 12.33 2.942 2.522v.56L6.512 23.816v-.56l2.755-2.615.093-12.049-2.382-1.821-2.521 1.074v-.56zm10.74 15.672L8.528 7.375v10.308l2.615 2.195zM16.596 6.3l-2.054-1.821h-.98l-5.648 10.88v-8.21l1.54-1.214V5.375l-4.575 1.588v.56l1.634 1.307.046 11.862-1.728 1.448v.56l4.996-1.027v-.56l-1.587-1.448 6.583-12.607v10.07l-2.288 1.915v.56l5.23-1.074v-.56l-1.96-1.728-.046-10.45 2.24-1.96v-.56h-1.634z"/>
                </svg>
              </div>
              <div>
                <h2 className="text-xl font-bold text-zinc-100">Notion Workspace</h2>
                <p className="text-xs font-bold text-ringaccent uppercase tracking-widest text-purple-400">
                  {notionStatus?.connected ? "Securely Connected" : "Not Linked"}
                </p>
              </div>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Enable Ring to read and write notes to your Notion workspace. Perfect for saving conversational summaries and ideas automatically.
            </p>
          </div>

          {!notionStatus?.connected ? (
            <button 
              onClick={handleConnectNotion}
              className="px-8 py-3 bg-purple-500/20 text-purple-300 border border-purple-500/30 font-bold rounded-2xl hover:bg-purple-500/30 transition-all active:scale-95 whitespace-nowrap"
            >
              Link Account
            </button>
          ) : (
            <div className="flex flex-col gap-3 items-end">
              <div className="flex items-center gap-2 px-6 py-3 bg-purple-500/10 text-purple-400 rounded-2xl border border-purple-500/20">
                <Check className="w-5 h-5" />
                <span className="font-bold">Active</span>
              </div>
              <button 
                onClick={onDisconnectNotion}
                className="text-xs font-bold text-zinc-500 hover:text-red-400 transition-colors uppercase tracking-widest text-center pr-2"
              >
                Disconnect
              </button>
            </div>
          )}
        </div>
      </div>

      {!status?.connected && (
        <div className="flex gap-4 p-6 bg-ringaccent/5 border border-ringaccent/10 rounded-[28px] text-ringaccent">
           <AlertCircle className="w-6 h-6 flex-shrink-0" />
           <div className="space-y-1">
             <p className="text-sm font-bold">Heads up!</p>
             <p className="text-xs leading-relaxed opacity-80">
               Integrating your workspace allows Ring to automatically resolve dates, find relevant files during conversations, and help you draft emails without context-switching.
             </p>
           </div>
        </div>
      )}
    </div>
  );
}
