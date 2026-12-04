import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"], weight: ["400", "500"] });
const text = Hanken_Grotesk({ variable: "--font-text", subsets: ["latin"], weight: ["400", "500", "600"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"], weight: ["400", "500"] });

// Link previews need an absolute image URL: the deployed site (SITE_URL, or Vercel's production domain), else local.
const site =
  process.env.SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: "Probably: an LP agent that says how sure it is",
  description:
    "Probably reads every swap in three SaucerSwap V2 pools on Hedera, learns which pool and range pays more than holding, moves liquidity only when it's sure, and logs every decision to Hedera Consensus Service.",
  openGraph: {
    title: "Probably: where should your liquidity sit this hour?",
    description: "An LP agent on Hedera that learns from every real swap, follows your rule, and writes every decision to Hedera before the hour plays out.",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#F3F5F2", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
