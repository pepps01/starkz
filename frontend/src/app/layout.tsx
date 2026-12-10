import type { Metadata } from "next";
import Link from "next/link";
import { Lato } from "next/font/google";
import { SiteHeader } from "@/components/site-header";
import { SessionProvider } from "@/lib/session";
import { themeInitScript } from "@/lib/theme-script";
import "./globals.css";

const lato = Lato({ variable: "--font-lato", subsets: ["latin"], weight: ["300", "400", "700", "900"] });

export const metadata: Metadata = {
  title: { default: "Starz — Prediction Market Exchange", template: "%s · Starz" },
  description: "Trade YES and NO contracts on the outcome of real-world events. Demo mode: virtual credits only.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the theme script sets data-theme on <html> before React hydrates.
    <html lang="en-NG" className={`${lato.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-canvas text-ink text-sm">
        <SessionProvider>
          <SiteHeader />
          {children}
        </SessionProvider>
        <footer className="mt-auto border-t border-line bg-surface">
          <div className="mx-auto max-w-7xl px-6 py-6 text-xs text-muted leading-relaxed">
            Starz is in demo mode. All balances are virtual credits with no cash value. No real money is deposited,
            traded or withdrawn while regulatory approvals are outstanding.{" "}
            <Link href="/developers" className="font-semibold text-ink hover:underline">
              API reference
            </Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
