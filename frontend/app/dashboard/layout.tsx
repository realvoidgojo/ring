"use client";

import { ReactNode, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Wordmark from "@/components/Wordmark";
import { UsageWarning } from "@/components/Usage";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  ChartNoAxesColumn,
  Box,
  Brain,
  Calendar,
  CheckSquare,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeft,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";
import { MOCK_CONVERSATIONS } from "@/lib/demoData";
import { clearSession } from "@/lib/auth";
import {
  deleteConversation,
  getProfile,
  listConversations,
  listReminders,
} from "@/lib/api";
import type { Conversation } from "@/lib/types";
import { OnboardingModal } from "@/components/OnboardingModal";
import { Sauron } from "@/components/Sauron";
import { WorkspaceTour, tourSteps } from "@/components/WorkspaceTour";

const WORKSPACE_LINKS = [
  { href: "/dashboard/tasks", icon: CheckSquare, label: "Tasks" },
  { href: "/dashboard/reminders", icon: Bell, label: "Reminders" },
  { href: "/dashboard/calendar", icon: Calendar, label: "Calendar" },
  { href: "/dashboard/memory", icon: Brain, label: "Memory" },
  { href: "/dashboard/apps", icon: Box, label: "Apps" },
  { href: "/dashboard/usage", icon: ChartNoAxesColumn, label: "Usage" },
];

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [due, setDue] = useState<string[]>([]);
  const [chats, setChats] = useState<Conversation[]>([]);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [profile, setProfile] = useState<{ display_name: string | null; onboarded: boolean } | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [tour, setTour] = useState<number | null>(null);
  const showTourMenu = tour !== null && tourSteps[tour].menu;
  const [demoMode, setDemoMode] = useState(false);

  const loadChats = useCallback(async () => {
    if (await isDemoUser()) {
      setDemoMode(true);
      setChats(MOCK_CONVERSATIONS);
      return;
    }
    const userId = await getRealUserId();
    if (!userId || userId === MOCK_USER_ID) return;
    try {
      const rows = await listConversations(userId);
      setChats(rows);
    } catch {
      /* Retry when network or session recovers. */
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let disposed = false;

    const init = async () => {
      await loadChats();
      const demo = await isDemoUser();
      const userId = await getRealUserId();
      if (demo || !userId || userId === MOCK_USER_ID || disposed) return;

      const checkReminders = async () => {
        if (disposed || document.hidden) return;
        try {
          const rows = await listReminders(userId);
          const titles = rows
            .filter((r) => r.status === "pending" && Date.parse(r.remind_at) <= Date.now())
            .map((r) => r.title);
          if (!disposed) setDue(titles);
        } catch {
          /* Retry when active. */
        }
      };

      void checkReminders();
      timer = setInterval(checkReminders, 60000);

      try {
        const prof = await getProfile();
        if (!disposed) {
          setProfile(prof);
          if (!prof.onboarded) setShowOnboarding(true);
        }
      } catch {
        /* Profile fetch failed silently. */
      }
    };

    void init();

    const onChatsUpdated = () => {
      void loadChats();
    };
    window.addEventListener("ring:conversations-updated", onChatsUpdated);
    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      window.removeEventListener("ring:conversations-updated", onChatsUpdated);
    };
  }, [loadChats]);

  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [pathname]);

  const startNewChat = () => {
    setMobileDrawerOpen(false);
    const request = new Event("ring:new-chat", { cancelable: true });
    if (window.dispatchEvent(request)) router.push("/dashboard");
  };

  const handleDeleteChat = async (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    const previous = chats;
    setChats((prev) => prev.filter((c) => c.id !== id));
    if (!demoMode) {
      try {
        await deleteConversation(id);
      } catch {
        setChats(previous);
        return;
      }
    }
    if (pathname === `/dashboard/conversations/${id}`) {
      router.push("/dashboard");
    }
  };

  const logout = () => {
    clearSession();
    localStorage.clear();
    router.push("/");
  };

  const currentPageLabel =
    WORKSPACE_LINKS.find((l) => pathname.startsWith(l.href))?.label ||
    (pathname.startsWith("/dashboard/conversations/")
      ? chats.find((c) => `/dashboard/conversations/${c.id}` === pathname)?.summary || "Chat"
      : "Ring");

  const isChatRoute =
    pathname === "/dashboard" ||
    pathname === "/dashboard/record" ||
    pathname === "/dashboard/chat" ||
    pathname === "/dashboard/journal" ||
    pathname.startsWith("/dashboard/conversations/");

  const displayName = profile?.display_name || (demoMode ? "Demo User" : "Account");
  const initial = displayName.trim().charAt(0).toUpperCase() || "R";

  const renderSidebar = (mobile = false) => (
    <div className="flex h-full flex-col bg-[#0f0f10] text-zinc-200">
      <div className="flex h-14 items-center justify-between px-3">
        <button
          type="button"
          onClick={startNewChat}
          className="px-2 text-base text-white"
        >
          <Wordmark />
        </button>
        {mobile ? (
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label="Close menu"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setDesktopSidebarOpen(false)}
            aria-label="Collapse sidebar"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={startNewChat}
          data-guide="new"
          className="flex w-full items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 transition-colors duration-150"
        >
          <SquarePen className="h-4 w-4 text-zinc-300 shrink-0" />
          New chat
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 space-y-6">
        <div className="space-y-0.5">
          {WORKSPACE_LINKS.map((link) => {
            const active = pathname === link.href || pathname.startsWith(link.href + "/");
            return (
              <Link
                key={link.href}
                data-guide={link.label}
                href={link.href as any}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                  active
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                }`}
              >
                <link.icon className="h-4 w-4 shrink-0" />
                {link.label}
              </Link>
            );
          })}
        </div>

        <div className="space-y-1">
          <div className="px-3 pb-1 text-xs font-medium text-zinc-500">Chats</div>
          {chats.length === 0 ? (
            <p className="px-3 py-2 text-xs text-zinc-500">No chats yet.</p>
          ) : (
            <div className="space-y-0.5">
              {chats.map((chat) => {
                const href = `/dashboard/conversations/${chat.id}`;
                const active = pathname === href;
                const title = chat.summary?.trim() || "New chat";
                return (
                  <div
                    key={chat.id}
                    className={`group flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm transition-colors duration-150 ${
                      active
                        ? "bg-zinc-800 text-white"
                        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                    }`}
                  >
                    <Link
                      href={href as any}
                      className="flex min-w-0 flex-1 items-center gap-2.5 py-0.5"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      <span className="truncate">{title}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={(e) => void handleDeleteChat(e, chat.id)}
                      aria-label={`Delete ${title}`}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-500 opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:bg-zinc-700/60 hover:text-red-400 transition-colors duration-150"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          setMobileDrawerOpen(false);
          setTour(0);
        }}
        className="mx-2 mb-2 flex shrink-0 items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white"
      >
        <Sauron pose="ring" className="w-8" />
        Tour with Sauron
      </button>
      <div className="border-t border-zinc-800/80 p-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-medium text-white">
            {initial}
          </div>
          <span className="truncate text-sm font-medium text-zinc-200">{displayName}</span>
        </div>
        <button
          type="button"
          onClick={logout}
          aria-label="Sign out"
          title="Sign out"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400 transition-colors duration-150"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh bg-[#141416] text-zinc-100 overflow-hidden font-sans">
      {(desktopSidebarOpen || showTourMenu) && (
        <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-zinc-800/80">
          {renderSidebar(false)}
        </aside>
      )}

      {(mobileDrawerOpen || showTourMenu) && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-black/60"
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[82vw] h-full border-r border-zinc-800">
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col h-full">
        {/* Mobile header bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-[#0f0f10] px-3 md:hidden">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open menu"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="truncate px-2 text-sm font-medium text-white">
            {currentPageLabel}
          </span>
          <button
            type="button"
            onClick={startNewChat}
            aria-label="New chat"
            data-guide="new"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 transition-colors duration-150"
          >
            <SquarePen className="h-5 w-5" />
          </button>
        </header>

        {/* Desktop sidebar expand control when collapsed */}
        {!desktopSidebarOpen && !showTourMenu && (
          <div className="hidden md:flex items-center gap-2 border-b border-zinc-800/60 px-4 py-2 shrink-0">
            <button
              type="button"
              onClick={() => setDesktopSidebarOpen(true)}
              aria-label="Open sidebar"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={startNewChat}
              aria-label="New chat"
              data-guide="new"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors duration-150"
            >
              <SquarePen className="h-4 w-4" />
            </button>
            <span className="text-sm font-medium text-zinc-300">{currentPageLabel}</span>
          </div>
        )}

        {isChatRoute && !demoMode && <UsageWarning />}
        {due.length > 0 && (
          <Link
            href="/dashboard/reminders"
            role="status"
            className="block border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 shrink-0"
          >
            Due now: {due.join(", ")}
          </Link>
        )}

        <main
          className={`flex-1 min-w-0 min-h-0 ${
            isChatRoute ? "flex flex-col overflow-hidden" : "overflow-y-auto"
          }`}
        >
          {children}
        </main>
      </div>

      {showOnboarding ? (
        <OnboardingModal
          initialName={profile?.display_name ?? ""}
          onComplete={(name, startTour) => {
            setProfile({ display_name: name, onboarded: true });
            setShowOnboarding(false);
            setTour(startTour ? 0 : null);
          }}
        />
      ) : tour !== null && (
        <WorkspaceTour step={tour} onStep={setTour} />
      )}
    </div>
  );
}
