import { Geist_Mono, Inter } from "next/font/google";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

/** The classes that give <html> the app's two typefaces. For the root layout, and for global-error.tsx, which replaces it. */
export const fontClass = `${inter.variable} ${geistMono.variable}`;
