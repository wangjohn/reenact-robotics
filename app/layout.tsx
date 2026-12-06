import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

// The icons and the link preview image are the files beside this one (favicon.ico, icon.svg, apple-icon.png, opengraph-image.png).
export const metadata: Metadata = {
  metadataBase: new URL(process.env.BETTER_AUTH_URL || "http://localhost:3000"),
  title: "Reenact Robotics",
  description: "Teach a robot a tabletop task by showing it a video.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The script below sets data-sidebar before the first paint, so the server's markup need not match it.
    <html lang="en" className={`${inter.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        {/* A closed sidebar is drawn closed from the first paint, not closed after the page loads. */}
        <script dangerouslySetInnerHTML={{ __html: `document.documentElement.dataset.sidebar=localStorage.getItem("reenact.sidebar")||"open"` }} />
        {children}
      </body>
    </html>
  );
}
