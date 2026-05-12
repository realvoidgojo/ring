"use client";

import Navbar from "@/components/landing/Navbar";
import Hero from "@/components/landing/Hero";
import ProblemSection from "@/components/landing/ProblemSection";
import HowItWorks from "@/components/landing/HowItWorks";
import Features from "@/components/landing/Features";
import ComparisonTable from "@/components/landing/ComparisonTable";
import Roadmap from "@/components/landing/Roadmap";
import FAQ from "@/components/landing/FAQ";
import CTA from "@/components/landing/CTA";
import Footer from "@/components/landing/Footer";

export default function LandingPage() {
  return (
    <main className="bg-black min-h-screen selection:bg-ring-green selection:text-black">
      <Navbar />
      <Hero />
      
      <ProblemSection />
      <HowItWorks />
      <Features />
      <ComparisonTable />
      <Roadmap />
      <FAQ />
      <CTA />
      <Footer />
    </main>
  );
}