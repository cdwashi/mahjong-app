import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "American Mah Jongg — Laura's Simulator & Strategy Assistant",
  description: "152-tile American Mah Jongg with the Lightbulb strategy assistant. Programmed by Chuck.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
