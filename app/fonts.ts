import { Geist, Geist_Mono, Inter, Newsreader } from "next/font/google";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// Only the trial looks (app/looks.css) use these two.
const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin"] });

/** The classes that give <html> the app's two typefaces. For the root layout, and for global-error.tsx, which replaces it. */
export const fontClass = `${inter.variable} ${geistMono.variable} ${geist.variable} ${newsreader.variable}`;
