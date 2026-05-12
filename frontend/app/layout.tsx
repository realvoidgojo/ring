import "./globals.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ReminderToast } from "@/components/ReminderToast";
import { Montserrat } from "next/font/google";

const montserrat = Montserrat({ subsets: ["latin"], variable: "--font-montserrat" });

export const metadata: Metadata = {
  title: "Ring AI",
  description: "Voice-first neural agent for knowledge and workflow.",
  icons: {
    icon: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${montserrat.variable}`}>
      <body className="antialiased font-sans">
        {children}
        <ReminderToast />
      </body>
    </html>
  );
}

