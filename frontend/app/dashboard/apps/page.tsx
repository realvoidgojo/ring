"use client";

import { useEffect, useState } from "react";
import { Calendar, Mail, Folder, Check } from "lucide-react";
import { getGoogleAuthUrl, getGoogleStatus, updateGoogleSettings, disconnectGoogle } from "@/lib/api";
import { isDemoUser, getRealUserId, MOCK_USER_ID } from "@/lib/user";


export default function AppsPage() {
  const [status, setStatus] = useState<any>(null);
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
        const data = await getGoogleStatus(userId);
        setStatus(data);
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
      const data = await getGoogleAuthUrl(await getRealUserId() || MOCK_USER_ID);
      window.location.assign(data.url);
    } catch (err) {
      console.error("Failed to link Google Workspace:", err);
      alert("Failed to initiate Google connection");
    }
  };

  const onDisconnect = async () => {
    if (!confirm("Are you sure you want to disconnect Google Workspace?")) return;
    const userId = await getRealUserId() || MOCK_USER_ID;
    await disconnectGoogle(userId);
    setStatus({ connected: false });
  };

  const toggleSetting = async (key: string) => {
    const newVal = !status[key];

    const userId = await getRealUserId() || MOCK_USER_ID;
    try {
      await updateGoogleSettings(userId, { [key]: newVal });
      setStatus(await getGoogleStatus(userId));
    } catch {
      alert("Couldn’t change access. Please reconnect Google.");
    }
  };

  if (loading) return <div className="p-8 text-zinc-400">Loading integrations...</div>;

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-12 font-sans">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-zinc-100">Connected apps</h1>
        <p className="text-zinc-400">Manage how Ring interacts with your Google accounts.</p>
      </header>

      {/* Connection Card */}
      <div className="bg-ringcard border border-ringborder/50 rounded-2xl p-8 overflow-hidden relative group">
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
                <p className="text-xs font-bold text-ringaccent ">
                  {status?.connected ? "Connected" : "Not Linked"}
                </p>
              </div>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Google will ask for Calendar, Drive and Gmail access. You can turn off individual services here or revoke access in your Google account.
            </p>
          </div>

          {!status?.connected ? (
            <button 
              onClick={handleConnect}
              className="px-8 py-3 bg-ringaccent text-black font-bold rounded-2xl hover:opacity-90"
            >
              Connect Google
            </button>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 px-6 py-3 bg-ringaccent/10 text-ringaccent rounded-2xl border border-ringaccent/20">
                <Check className="w-5 h-5" />
                <span className="font-bold">Active</span>
              </div>
              <button 
                onClick={onDisconnect}
                className="text-xs font-bold text-zinc-400 hover:text-red-400 transition-colors  text-center"
              >
                Disconnect
              </button>
            </div>
          )}
        </div>

        {status?.connected && (
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {[
              { key: "enabled_calendar", icon: Calendar, label: "Calendar", desc: "Manage events" },
              { key: "enabled_drive", icon: Folder, label: "Drive", desc: "Search, read and manage files" },
              { key: "enabled_mail", icon: Mail, label: "Gmail", desc: "Read, draft, send and trash mail" },
            ].map((srv) => (
              <div key={srv.key} className="p-6 bg-zinc-900/50 rounded-3xl border border-white/5 space-y-4">
                <div className="flex justify-between items-start">
                  <div className="p-2 bg-white/5 rounded-lg">
                    <srv.icon className="w-5 h-5 text-zinc-300" />
                  </div>
                  <button 
                    aria-label={srv.label} role="switch" aria-checked={!!status[srv.key]} onClick={() => toggleSetting(srv.key)}
                    className={`w-12 h-6 rounded-full relative transition-all duration-300 ${status[srv.key] ? 'bg-ringaccent' : 'bg-zinc-700'}`}
                  >
                    <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all duration-300 shadow-sm ${status[srv.key] ? 'left-[26px]' : 'left-1'}`} />
                  </button>
                </div>
                <div>
                  <h3 className="font-bold text-zinc-100">{srv.label}</h3>
                  <p className="text-[11px] text-zinc-400 font-medium">{srv.desc}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

    </div>
  );
}
