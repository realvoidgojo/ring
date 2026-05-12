import type { Conversation } from "@/lib/types";
import Link from "next/link";

export function ConversationCard({ conversation }: { conversation: Conversation }) {
  return (
    <Link href={`/dashboard/conversations/${conversation.id}` as any} className="block h-full">
      <article className="group h-full rounded-[32px] bg-ringcard border border-ringborder/50 p-6 hover:bg-white/5 hover:border-ringaccent/30 transition-all duration-300">
        <div className="flex justify-between items-start mb-4">
          <h3 className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest group-hover:text-ringaccent transition-colors">
            {new Date(conversation.created_at).toLocaleString("en-IN", { 
              timeZone: "Asia/Kolkata", 
              month: 'short', 
              day: 'numeric', 
              hour: '2-digit', 
              minute: '2-digit' 
            })}
          </h3>
          <div className="w-2 h-2 rounded-full bg-ringaccent animate-pulse" />
        </div>
        
        <p className="text-zinc-300 line-clamp-3 text-sm leading-relaxed group-hover:text-white transition-colors">
          {conversation.summary || conversation.transcript.slice(0, 180)}
        </p>

        <div className="mt-6 flex flex-wrap gap-2">
          {(conversation.tags || []).map((tag) => (
            <span key={tag} className="rounded-full bg-ringaccent/5 border border-ringaccent/10 px-3 py-1 text-[10px] font-bold text-ringaccent uppercase tracking-tighter">
              {tag}
            </span>
          ))}
        </div>
      </article>
    </Link>
  );
}

