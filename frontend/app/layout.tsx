import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Twiggy Genie — A little magic. A great meal.",
  description:
    "Your personal food companion. Safe, thoughtful ordering through AI and MCP.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
