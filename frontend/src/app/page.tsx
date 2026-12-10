import { Suspense } from "react";
import { MarketExplorer } from "@/components/market-explorer";
import { api } from "@/lib/api";
import type { ApiMarket } from "@/lib/api-types";

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-6 py-10">
      <Suspense fallback={<div aria-hidden="true" className="h-[640px] animate-pulse rounded-2xl bg-sunken/60" />}>
        <HomeMarkets />
      </Suspense>
    </main>
  );
}

/** Server-renders the current market list; the explorer then keeps it fresh in the browser. */
async function HomeMarkets() {
  let initial: ApiMarket[] | undefined;
  try {
    initial = await api.markets();
  } catch {
    initial = undefined; // the explorer shows the error and keeps retrying
  }
  return <MarketExplorer initialMarkets={initial} />;
}
