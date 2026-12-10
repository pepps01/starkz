import type { Metadata } from "next";
import { PortfolioView } from "@/components/portfolio-view";
import { PageTitle, RequireSession } from "@/components/ui";

export const metadata: Metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-6 py-10">
      <PageTitle sub="Your positions, resting orders and trade history. Values use each market’s last traded price.">Portfolio</PageTitle>
      <RequireSession title="portfolio">
        <PortfolioView />
      </RequireSession>
    </main>
  );
}
