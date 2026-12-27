import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Twiggy — Good food. Good mood.",
  description:
    "Discover restaurants near you, find your next favourite meal with Genie, and follow every step of your order.",
  icons: { icon: "/favicon.svg" },
  other: {
    "twiggy-api-origin":
      process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000",
    "twiggy-image-mode":
      process.env.NEXT_PUBLIC_API_URL === "same-origin"
        ? "direct"
        : "optimized",
  },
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
