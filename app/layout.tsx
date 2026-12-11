import type { Metadata } from "next";
import { fontClass } from "./fonts";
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
        {/* The sidebar layout (app/looks.css) is the default. An address with ?preview=off puts the older layout back in this browser and ?preview=sidebar undoes that; it is set before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: `var m=/[?&]preview=(\\w+)/.exec(location.search),k="reenact.look";if(m){if(m[1]==="off")localStorage.setItem(k,"off");else localStorage.removeItem(k)}if(localStorage.getItem(k)!=="off")document.documentElement.dataset.look="list"` }} />
        {children}
      </body>
    </html>
  );
}
