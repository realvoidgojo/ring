"use client";

import { ReactNode, useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MessageSquare, Mic, RotateCcw, Box, CheckSquare, Brain, LogOut, Menu, X, Bell, Calendar, FileText, LayoutGrid, MoreHorizontal } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { getRealUserId, MOCK_USER_ID } from "@/lib/user";
import { supabase } from "@/lib/supabase";
import { syncTokens, getProfile } from "@/lib/api";
import { OnboardingModal } from "@/components/OnboardingModal";


export default function DashboardLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [profile, setProfile] = useState<{ display_name: string | null, onboarded: boolean } | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  const getLinkClass = (href: string) => {
    const isActive = pathname === href;
    const baseClass = "flex items-center gap-3 px-3 py-2 text-sm font-medium transition-all duration-200 rounded-xl";
    const activeClass = "bg-ringaccent/10 text-ringaccent shadow-[0_0_15px_rgba(0,178,156,0.1)]";
    const inactiveClass = "text-zinc-500 hover:text-zinc-100 hover:bg-white/5";

    return `${baseClass} ${isActive ? activeClass : inactiveClass}`;
  };

  const logout = async () => {
    try {
      await supabase.auth.signOut();
      localStorage.clear();
      // Clear all cookies
      document.cookie.split(";").forEach((c) => {
        document.cookie = c
          .replace(/^ +/, "")
          .replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
      });
      router.push("/");
    } catch (err) {
      console.error("Logout failed:", err);
      localStorage.clear();
      router.push("/");
    }
  };

  useEffect(() => {
    // Request notification permission
    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        Notification.requestPermission();
      }
    }

    let ws: WebSocket | null = null;
    let authSub: any = null;

    const init = async () => {
      // Get base URL and default to the Render backend provided by user
      const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "https://ring-main-69v8.onrender.com").replace(/\/$/, "");
      
      // Ping the backend to wake up the free tier instance
      fetch(`${base}/`).catch(err => console.log("Backend wake-up ping error:", err));

      const userId = await getRealUserId();
      if (!userId || userId === MOCK_USER_ID) return;

      // Fetch Profile
      try {
        const prof = await getProfile();
        setProfile(prof);
        if (!prof.onboarded) {
          setShowOnboarding(true);
        }
      } catch (err) {
        console.error("Failed to fetch profile", err);
      }

      const protocol = base.startsWith("https") ? "wss:" : "ws:";
      const host = base.replace(/^https?:\/\//, "");

      // Connect to notification websocket
      ws = new WebSocket(`${protocol}//${host}/api/ws/notifications/${userId}`);

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          console.log("DEBUG: Received notification:", data);

          if (data.type === "reminder" && "Notification" in window && Notification.permission === "granted") {
            new Notification("Ring Reminder", {
              body: data.title,
              icon: "/favicon.ico",
            });
          }
        } catch (err) {
          console.error("Failed to parse notification", err);
        }
      };

      ws.onclose = () => {
        console.log("DEBUG: Notification websocket closed");
      };
    };

    init();

    return () => {
      if (ws) ws.close();
      if (authSub) authSub.unsubscribe();
    };
  }, []);


  const navLinks = [
    { href: "/dashboard", icon: MessageSquare, label: "Conversations" },
    { href: "/dashboard/record", icon: Mic, label: "Record" },
    { href: "/dashboard/journal", icon: RotateCcw, label: "Journal" },
  ];

  const featureLinks = [
    { href: "/dashboard/apps", icon: Box, label: "My Apps" },
    { href: "/dashboard/tasks", icon: CheckSquare, label: "Tasks" },
    { href: "/dashboard/reminders", icon: Bell, label: "Reminders" },
    { href: "/dashboard/memory", icon: Brain, label: "Memories" },
    { href: "/dashboard/notes", icon: FileText, label: "Notes" },
    { href: "/dashboard/calendar", icon: Calendar, label: "Calendar" },
  ];

  const mobileNavLinks = [
    { href: "/dashboard", icon: MessageSquare, label: "Home" },
    { href: "/dashboard/journal", icon: RotateCcw, label: "Journal" },
    { href: "/dashboard/record", icon: Mic, label: "Record" },
    { href: "/dashboard/memory", icon: Brain, label: "Memory" },
  ];

  const SidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="p-4 pl-6 flex items-center justify-between">
        <div className="flex items-center gap-2 font-bold text-xl tracking-tighter">
          <span className="text-white">ring</span>
          <span className="text-[10px] bg-ringaccent/20 text-ringaccent px-1.5 py-0.5 rounded uppercase font-bold">Beta</span>
        </div>
      </div>

      <div className="px-6 mb-2">
        <div className="text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em] mb-1">User</div>
        <div className="text-sm font-medium text-zinc-300 truncate">
          {profile?.display_name || "New User"}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-4 py-2 space-y-1.5 mt-4">
        {navLinks.map((link) => (
          <Link key={link.href} href={link.href as any} className={getLinkClass(link.href)}>
            <link.icon className="w-4 h-4" />
            {link.label}
          </Link>
        ))}

        <div className="mt-8 mb-2 px-3 text-[10px] font-bold text-zinc-600 uppercase tracking-[0.2em]">Features</div>

        {featureLinks.map((link) => (
          <Link key={link.href} href={link.href as any} className={getLinkClass(link.href)}>
            <link.icon className="w-4 h-4" />
            {link.label}
          </Link>
        ))}
      </nav>

      <div className="p-4 border-t border-ringborder">
        <button
          onClick={logout}
          className="flex items-center gap-3 px-3 py-2 w-full text-sm font-medium text-zinc-500 hover:text-red-400 hover:bg-red-400/5 transition-all duration-200 rounded-xl"
        >
          <LogOut className="w-4 h-4" />
          Logout
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-ringbg text-zinc-100 overflow-hidden relative font-sans">
      {/* Sidebar Desktop */}
      <aside className="hidden md:flex w-64 max-w-[260px] flex-shrink-0 flex-col border-r border-ringborder bg-ringcard">
        <SidebarContent />
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 relative h-full overflow-y-auto pb-24 md:pb-0">
        {children}
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 h-20 bg-ringcard/80 backdrop-blur-xl border-t border-ringborder z-50 px-4 flex items-center justify-between">
        {mobileNavLinks.map((link) => {
          const isActive = pathname === link.href;
          return (
            <Link 
              key={link.href} 
              href={link.href as any}
              className={`flex flex-col items-center gap-1 transition-all duration-300 ${isActive ? 'text-ringaccent' : 'text-zinc-500'}`}
            >
              <div className={`p-2 rounded-xl transition-all duration-300 ${isActive ? 'bg-ringaccent/10 scale-110' : 'hover:bg-white/5'}`}>
                <link.icon className={`w-5 h-5 ${isActive ? 'animate-pulse' : ''}`} />
              </div>
              <span className={`text-[9px] font-bold uppercase tracking-tighter ${isActive ? 'opacity-100' : 'opacity-40'}`}>
                {link.label}
              </span>
            </Link>
          );
        })}
        
        {/* Mobile More Button */}
        <button 
          onClick={() => setIsMobileMenuOpen(true)}
          className={`flex flex-col items-center gap-1 transition-all duration-300 ${isMobileMenuOpen ? 'text-ringaccent' : 'text-zinc-500'}`}
        >
          <div className={`p-2 rounded-xl transition-all duration-300 ${isMobileMenuOpen ? 'bg-ringaccent/10 scale-110' : 'hover:bg-white/5'}`}>
            <LayoutGrid className="w-5 h-5" />
          </div>
          <span className="text-[9px] font-bold uppercase tracking-tighter opacity-40">
            More
          </span>
        </button>

        {/* Mobile Logout (Alternative: Move to More menu) */}
        <button 
          onClick={logout}
          className="flex flex-col items-center gap-1 text-zinc-500 hover:text-red-400 transition-all duration-300"
        >
          <div className="p-2 rounded-xl hover:bg-red-400/10">
            <LogOut className="w-5 h-5" />
          </div>
          <span className="text-[9px] font-bold uppercase tracking-tighter opacity-40">
            Exit
          </span>
        </button>
      </nav>

      {/* Mobile More Drawer */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] md:hidden"
            />
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              className="fixed bottom-0 left-0 right-0 bg-ringcard border-t border-ringborder rounded-t-[32px] p-6 pb-12 z-[70] md:hidden"
            >
              <div className="flex justify-between items-center mb-8">
                <h2 className="text-xl font-bold text-white tracking-tighter">Explore</h2>
                <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 bg-white/5 rounded-full text-zinc-400">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-6">
                {featureLinks.map((link) => (
                  <Link 
                    key={link.href} 
                    href={link.href as any}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="flex flex-col items-center gap-3 group"
                  >
                    <div className="w-14 h-14 rounded-2xl bg-white/5 flex items-center justify-center group-hover:bg-ringaccent/10 transition-colors group-active:scale-95 duration-200">
                      <link.icon className="w-6 h-6 text-zinc-300 group-hover:text-ringaccent transition-colors" />
                    </div>
                    <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest text-center">
                      {link.label}
                    </span>
                  </Link>
                ))}
                
                {/* Additional Links in More menu */}
                <button 
                  onClick={logout}
                  className="flex flex-col items-center gap-3 group"
                >
                  <div className="w-14 h-14 rounded-2xl bg-red-500/5 flex items-center justify-center group-hover:bg-red-500/10 transition-colors group-active:scale-95 duration-200">
                    <LogOut className="w-6 h-6 text-red-400" />
                  </div>
                  <span className="text-[10px] font-bold text-red-500/60 uppercase tracking-widest text-center">
                    Logout
                  </span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <OnboardingModal 
        isOpen={showOnboarding} 
        onComplete={(name) => {
          setProfile(prev => prev ? { ...prev, display_name: name, onboarded: true } : { display_name: name, onboarded: true });
          setShowOnboarding(false);
        }}
      />
    </div>
  );
}
