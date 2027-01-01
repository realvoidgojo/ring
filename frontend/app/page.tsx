"use client";

import Navbar from "@/components/landing/Navbar";
import Hero from "@/components/landing/Hero";
import MemoryPrompt from "@/components/landing/MemoryPrompt";
import WorkspaceGrid from "@/components/landing/WorkspaceGrid";
import Features from "@/components/landing/Features";
import ComparisonTable from "@/components/landing/ComparisonTable";
import FAQ from "@/components/landing/FAQ";
import CTA from "@/components/landing/CTA";
import Keeper from "@/components/landing/Keeper";
import Footer from "@/components/landing/Footer";

export default function LandingPage() {
  return (
    <main className="bg-black min-h-screen selection:bg-ring-green selection:text-black">
      <Navbar />
      <Hero />
      <MemoryPrompt />
      <WorkspaceGrid />
      <Features />
      <ComparisonTable />
      <FAQ />
      <CTA />
      <Footer />
      <Keeper />
    </main>
  );
}
