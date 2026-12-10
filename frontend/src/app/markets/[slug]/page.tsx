import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { MarketDetail } from "@/components/market-detail";
import { ErrorNotice } from "@/components/ui";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/api-client";

const loadMarket = cache((slug: string) => api.market(slug));

export async function generateMetadata(props: PageProps<"/markets/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  try {
    return { title: (await loadMarket(slug)).question };
  } catch {
    return { title: "Market" };
  }
}

export default function MarketPage(props: PageProps<"/markets/[slug]">) {
  return (
    <Suspense fallback={<MarketSkeleton />}>
      <MarketContent params={props.params} />
    </Suspense>
  );
}

async function MarketContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const loaded = await Promise.all([loadMarket(slug), api.history(slug)]).then(
    ([market, history]) => ({ market, history, error: null }),
    (error: unknown) => ({ market: null, history: null, error }),
  );
  if (isApiError(loaded.error, "not_found")) notFound();
  if (!loaded.market) {
    return (
      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <ErrorNotice error={loaded.error} />
      </main>
    );
  }
  return <MarketDetail initialMarket={loaded.market} initialHistory={loaded.history} />;
}

function MarketSkeleton() {
  return (
    <main aria-hidden="true" className="mx-auto flex w-full max-w-7xl flex-wrap items-start gap-6 px-6 pt-7 pb-12">
      <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
        <div className="h-24 animate-pulse rounded-2xl bg-sunken/60" />
        <div className="h-80 animate-pulse rounded-2xl bg-sunken/60" />
        <div className="h-64 animate-pulse rounded-2xl bg-sunken/60" />
      </div>
      <div className="h-[560px] min-w-[300px] flex-[1_1_340px] animate-pulse rounded-2xl bg-sunken/60" />
    </main>
  );
}
