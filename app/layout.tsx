import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Video Layout Editor",
  description: "Private layout & frame editor - your video never leaves your device.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
