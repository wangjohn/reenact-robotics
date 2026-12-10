import type { Metadata } from "next";
import { fontClass } from "./fonts";
import { LookPicker } from "@/components/LookPicker";
import "./globals.css";
import "./looks.css";

// The icons and the link preview image are the files beside this one (favicon.ico, icon.svg, apple-icon.png, opengraph-image.png).
export const metadata: Metadata = {
  metadataBase: new URL(process.env.BETTER_AUTH_URL || "http://localhost:3000"),
  title: "Reenact Robotics",
  description: "Teach a robot a tabletop task by showing it a video.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The script below sets data-sidebar before the first paint, so the server's markup need not match it.
    <html lang="en" className={`${fontClass} h-full antialiased`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        {/* A closed sidebar is drawn closed from the first paint, not closed after the page loads. */}
        <script dangerouslySetInnerHTML={{ __html: `document.documentElement.dataset.sidebar=localStorage.getItem("reenact.sidebar")||"open"` }} />
        {/* The trial looks (app/looks.css): any address with ?looks turns the picker on, and the look chosen is drawn from the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: `var l=localStorage.getItem("reenact.look");if(!l&&/[?&]looks\\b/.test(location.search))localStorage.setItem("reenact.look",l="current");if(l)document.documentElement.dataset.look=l` }} />
        {children}
        <LookPicker />
      </body>
    </html>
  );
}
