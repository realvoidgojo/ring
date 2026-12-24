import Link from "next/link";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#090909] text-zinc-300 p-8 md:p-24 max-w-4xl mx-auto space-y-12">
      <Link href="/" className="text-zinc-500 hover:text-white transition-colors">← Back to home</Link>
      
      <header className="space-y-4">
        <h1 className="text-4xl font-bold text-white tracking-tight">Privacy Policy</h1>
        <p className="text-sm text-zinc-500 italic">Last updated: April 17, 2026</p>
      </header>

      <section className="space-y-6 leading-relaxed">
        <p>
          At Ring AI, we take your privacy seriously. This policy outlines how we handle your data when you use our voice-first assistant.
        </p>

        <h2 className="text-xl font-bold text-white pt-4">1. Data Collection</h2>
        <p>
          We collect voice transcripts, extracted tasks, and reminders to provide our services. When you connect Google Workspace, we access your calendar, Drive files and emails only to perform actions you explicitly request.
        </p>

        <h2 className="text-xl font-bold text-white pt-4">2. Data Security</h2>
        <p>
          Ring stores connection tokens in its database so it can access linked services. Disconnect apps in My Apps and revoke permissions with the provider to end access.
        </p>

        <h2 className="text-xl font-bold text-white pt-4">3. Data Sharing</h2>
        <p>
          Google OAuth handles sign-in and Prisma Postgres stores application data. Groq processes chat and extraction requests. Google processes embeddings. Browser speech may use a remote recognition service. Optional Vapi calls send audio to Vapi and its configured providers.
        </p>
      </section>

      <footer className="pt-24 text-center text-zinc-600 text-sm">
        &copy; 2026 Ring AI. All rights reserved.
      </footer>
    </div>
  );
}
