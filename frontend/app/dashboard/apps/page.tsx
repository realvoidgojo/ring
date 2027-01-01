"use client";

import { useEffect, useState } from "react";
import { Calendar, Check, CheckSquare, Folder, Mail } from "lucide-react";
import {
  disconnectGoogle,
  getGoogleAuthUrl,
  getGoogleStatus,
  updateGoogleSettings,
} from "@/lib/api";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";

export default function AppsPage() {
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    async function load() {
      if (await isDemoUser()) {
        setStatus({ connected: false });
        setLoading(false);
        return;
      }
      try {
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const data = await getGoogleStatus(userId);
        setStatus(data);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  const handleConnect = async () => {
    setNotice("");
    if (await isDemoUser()) {
      setNotice("Sign in to connect Google Workspace.");
      return;
    }
    try {
      const data = await getGoogleAuthUrl((await getRealUserId()) || MOCK_USER_ID);
      window.location.assign(data.url);
    } catch {
      setNotice("Could not start Google connection.");
    }
  };

  const onDisconnect = async () => {
    setNotice("");
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      await disconnectGoogle(userId);
      setStatus({ connected: false });
      setConfirmDisconnect(false);
    } catch {
      setNotice("Could not disconnect Google.");
    }
  };

  const toggleSetting = async (key: string) => {
    setNotice("");
    if (key === "enabled_tasks" && !status?.tasks_scope_granted) {
      await handleConnect();
      return;
    }
    const newVal = !status[key];
    const userId = (await getRealUserId()) || MOCK_USER_ID;
    try {
      await updateGoogleSettings(userId, { [key]: newVal });
      setStatus(await getGoogleStatus(userId));
    } catch {
      setNotice("Could not update access. Reconnect Google to grant the requested permission.");
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-zinc-400">Loading apps…</div>;
  }

  const services = [
    { key: "enabled_calendar", icon: Calendar, label: "Calendar", desc: "Read and create events" },
    { key: "enabled_drive", icon: Folder, label: "Drive", desc: "Search, read, and create files" },
    { key: "enabled_mail", icon: Mail, label: "Gmail", desc: "Read, draft, and send emails" },
    { key: "enabled_tasks", icon: CheckSquare, label: "Tasks", desc: "Manage and synchronize tasks" },
  ];

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-8 space-y-6 font-sans">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Apps</h1>
        <p className="text-sm text-zinc-400">
          Connect Google to use Calendar, Drive, Gmail, and Tasks across Ring.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {notice}
        </div>
      )}

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3 sm:p-5 md:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 max-w-lg">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950">
              <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-medium text-white">Google Workspace</h2>
              <p className="text-xs text-zinc-400">
                {status?.connected ? "Connected" : "Not connected"}
              </p>
            </div>
          </div>

          {!status?.connected ? (
            <button
              type="button"
              onClick={() => void handleConnect()}
              className="rounded-xl bg-ringaccent px-5 py-2.5 text-sm font-medium text-black hover:opacity-90 transition-opacity duration-150 shrink-0"
            >
              Connect Google
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-ringaccent/25 bg-ringaccent/10 px-3 py-1.5 text-xs font-medium text-ringaccent">
                <Check className="h-3.5 w-3.5" />
                Connected
              </span>
              {confirmDisconnect ? (
                <>
                  <button
                    type="button"
                    onClick={() => void onDisconnect()}
                    className="rounded-xl bg-red-500/20 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/30 transition-colors duration-150"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(false)}
                    className="rounded-xl border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(true)}
                  className="rounded-xl border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-red-500/40 hover:text-red-300 transition-colors duration-150"
                >
                  Disconnect
                </button>
              )}
            </div>
          )}
        </div>

        {status?.connected && (
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4 border-t border-zinc-800 pt-5">
            {services.map((srv) => {
              const needsTasksGrant = srv.key === "enabled_tasks" && !status?.tasks_scope_granted;
              return (
                <div
                  key={srv.key}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3 sm:p-4 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <srv.icon className="h-4 w-4 text-zinc-300" />
                      <button
                        type="button"
                        aria-label={srv.label}
                        role="switch"
                        aria-checked={!!status[srv.key]}
                        onClick={() => void toggleSetting(srv.key)}
                        className={`relative h-6 w-11 rounded-full transition-colors duration-150 ${
                          status[srv.key] ? "bg-ringaccent" : "bg-zinc-700"
                        }`}
                      >
                        <span
                          className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-transform duration-150 ${
                            status[srv.key] ? "left-6" : "left-1"
                          }`}
                        />
                      </button>
                    </div>
                    <div>
                      <h3 className="text-sm font-medium text-white">{srv.label}</h3>
                      <p className="text-xs text-zinc-400">{srv.desc}</p>
                    </div>
                  </div>
                  {needsTasksGrant && (
                    <button
                      type="button"
                      onClick={() => void handleConnect()}
                      className="w-full rounded-lg border border-ringaccent/40 bg-ringaccent/10 px-2.5 py-1.5 text-xs font-medium text-ringaccent hover:bg-ringaccent/20 transition-colors"
                    >
                      Grant Tasks permission
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
