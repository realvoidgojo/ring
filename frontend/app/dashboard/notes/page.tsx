"use client";

import { useEffect, useState } from "react";
import { listNotes, getNote, createNote, updateNote, summarizeNote } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";
import { Note } from "@/lib/types";
import { FileText, Plus, RefreshCw, X, Sparkles, Send } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

export default function NotesPage() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [summary, setSummary] = useState<string | null>(null);
  const [summarizing, setSummarizing] = useState(false);

  const PARENT_PAGE_ID = process.env.NEXT_PUBLIC_NOTION_PARENT_PAGE_ID || "34b8f300a031804f9661eb9eda3411a3"; // Notion requires a parent page ID to create pages

  async function loadNotes() {
    setLoading(true);
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      if (await isDemoUser()) {
        setNotes([
          { id: "1", title: "Meeting Notes", created_time: new Date().toISOString() },
          { id: "2", title: "Project Ideas", created_time: new Date().toISOString() }
        ]);
        setLoading(false);
        return;
      }

      const data = await listNotes(userId);
      setNotes(data.notes || []);
    } catch (err: unknown) {
      setError("Notion integration might not be configured. " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadNotes();
  }, []);

  const handleOpenNote = async (noteId: string) => {
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      if (await isDemoUser()) {
        setSelectedNote({ id: noteId, title: "Demo Note", content: "This is a demo note content." });
        setSummary(null);
        return;
      }
      const data = await getNote(userId, noteId);
      setSelectedNote(data);
      setSummary(null);
    } catch (err: unknown) {
      alert("Failed to load note: " + (err instanceof Error ? err.message : String(err)));
    }
  };

  const handleCreateNote = async () => {
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      await createNote(userId, PARENT_PAGE_ID, newTitle, newContent);
      setIsCreating(false);
      setNewTitle("");
      setNewContent("");
      loadNotes();
    } catch (err: unknown) {
      alert("Failed to create note: " + (err instanceof Error ? err.message : String(err)));
    }
  };

  const handleSummarize = async () => {
    if (!selectedNote) return;
    setSummarizing(true);
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      if (await isDemoUser()) {
        setSummary("This is a demo summary.");
        return;
      }
      const data = await summarizeNote(userId, selectedNote.id);
      setSummary(data.summary);
    } catch (err: unknown) {
      alert("Failed to summarize note: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSummarizing(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-12 font-sans relative h-[calc(100vh-2rem)] flex flex-col">
      <header className="space-y-1 shrink-0 flex justify-between items-end">
        <div>
          <h1 className="text-4xl font-bold tracking-tighter text-white">Notes</h1>
          <p className="text-zinc-500 text-sm font-medium">Your knowledge base, powered by Notion.</p>
        </div>
        <button
          onClick={() => setIsCreating(true)}
          className="bg-ringaccent text-black px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-ringaccent/80 transition-colors"
        >
          <Plus className="w-4 h-4" /> New Note
        </button>
      </header>

      {error && <div className="text-red-500 shrink-0">{error}</div>}

      <div className="flex-1 flex gap-8 overflow-hidden">
        {/* Notes List */}
        <div className="w-1/3 flex flex-col gap-4 overflow-y-auto pr-4">
          {loading ? (
            <div className="text-zinc-500 animate-pulse">Loading notes...</div>
          ) : notes.length === 0 ? (
            <div className="text-zinc-600 italic text-sm">No notes found.</div>
          ) : (
            notes.map((note) => (
              <div
                key={note.id}
                onClick={() => handleOpenNote(note.id)}
                className={`bg-ringcard border ${selectedNote?.id === note.id ? 'border-ringaccent' : 'border-ringborder/50'} p-4 rounded-2xl cursor-pointer hover:border-ringaccent/50 transition-colors`}
              >
                <div className="flex items-center gap-3">
                  <FileText className="w-5 h-5 text-ringaccent shrink-0" />
                  <h3 className="text-zinc-100 font-bold truncate">{note.title}</h3>
                </div>
                <div className="mt-2 text-xs text-zinc-500">
                  {note.created_time ? new Date(note.created_time).toLocaleDateString() : 'N/A'}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Note Editor / Viewer */}
        <div className="flex-1 bg-ringcard border border-ringborder/50 rounded-3xl p-8 overflow-y-auto relative">
          {selectedNote ? (
            <div className="space-y-6">
              <div className="flex justify-between items-start">
                <h2 className="text-3xl font-bold text-white tracking-tighter">{selectedNote.title}</h2>
                <div className="flex gap-2">
                  <button
                    onClick={handleSummarize}
                    disabled={summarizing}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold uppercase tracking-widest text-ringaccent transition-colors disabled:opacity-50"
                  >
                    {summarizing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    Summarize
                  </button>
                  <button onClick={() => setSelectedNote(null)} className="p-1.5 hover:bg-white/10 rounded-lg text-zinc-500 hover:text-white transition-colors">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {summary && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="bg-purple-500/10 border border-purple-500/30 p-4 rounded-xl text-purple-200 text-sm leading-relaxed"
                  >
                    <div className="font-bold text-purple-400 mb-2 flex items-center gap-2"><Sparkles className="w-4 h-4" /> AI Summary</div>
                    {summary}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="text-zinc-300 leading-relaxed whitespace-pre-wrap font-serif">
                {selectedNote.content}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center h-full text-zinc-600 italic">
              Select a note to view its contents.
            </div>
          )}
        </div>
      </div>

      {/* Create Modal */}
      <AnimatePresence>
        {isCreating && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-ringcard border border-ringborder p-8 rounded-3xl w-full max-w-lg space-y-6"
            >
              <div className="flex justify-between items-center">
                <h2 className="text-xl font-bold text-white">Create Note</h2>
                <button onClick={() => setIsCreating(false)} className="text-zinc-500 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <input
                type="text"
                placeholder="Note Title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-ringaccent transition-colors"
              />
              <textarea
                placeholder="Write your thoughts..."
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                className="w-full h-40 bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-ringaccent transition-colors resize-none font-serif"
              />
              <div className="text-xs text-yellow-500 mb-2">Note: To create pages, ensure your Notion integration is connected to a parent page, and the `NEXT_PUBLIC_NOTION_PARENT_PAGE_ID` environment variable is set.</div>
              <button
                onClick={handleCreateNote}
                className="w-full bg-ringaccent text-black font-bold py-3 rounded-xl flex items-center justify-center gap-2 hover:bg-ringaccent/80 transition-colors"
              >
                <Send className="w-4 h-4" /> Create
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
