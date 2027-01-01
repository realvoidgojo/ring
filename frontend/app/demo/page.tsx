import Link from "next/link";
import Wordmark from "@/components/Wordmark";
import { Assistant } from "@/components/Assistant";

export default function DemoPage() {
  return <main className="min-h-screen bg-zinc-950 text-zinc-100 px-2 py-6 sm:py-12">
    <nav className="mx-auto flex max-w-2xl items-center justify-between px-4">
      <Link href="/"><Wordmark /></Link>
      <Link href="/dashboard" className="text-sm underline underline-offset-4">Explore the dashboard</Link>
    </nav>
    <p className="mx-auto max-w-2xl px-4 pt-10 pb-3 text-sm text-zinc-400">
      Guided demo with scripted replies. Use sample details. No email is sent.
    </p>
    <Assistant demo />
  </main>;
}
