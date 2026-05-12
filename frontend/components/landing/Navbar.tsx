"use client";

import Link from "next/link";

export default function Navbar() {
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-black/50 backdrop-blur-md">
      <div className="container mx-auto px-6 py-6 flex items-center justify-between">
        <div className="text-2xl font-bold text-white tracking-tight">
          Ring
        </div>
        
        <Link
          href="/login"
          className="px-6 py-2 rounded-full border border-ring-green text-sm font-medium text-ring-green hover:bg-ring-green hover:text-black transition-all duration-300"
        >
          Get Started
        </Link>
      </div>
    </nav>
  );
}
