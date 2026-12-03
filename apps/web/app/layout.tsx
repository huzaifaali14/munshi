import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./globals.css";
import { THEME_SCRIPT } from "../lib/theme";

export const metadata: Metadata = {
  title: { default: "Munshi", template: "%s · Munshi" },
  description: "Your WhatsApp-first personal organizer",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The script below may add the dark class before React takes over.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
