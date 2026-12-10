"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { ApiMarket } from "@/lib/api-types";
import {
  CATEGORIES,
  bestNoAsk,
  bestYesAsk,
  categoryName,
  change24hPts,
  impliedPct,
  toMarket,
  type CategoryId,
  type Market,
} from "@/lib/markets";
import { formatNairaCompact } from "@/lib/money";
import { formatDateShort } from "@/lib/dates";
import { usePoll } from "@/lib/use-poll";
import { FeaturedMarketCard } from "./featured-market-card";
import { ChangeText } from "./probability-bar";
import { ErrorNotice } from "./ui";

type SortKey = "trending" | "movers" | "volume" | "closing";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "trending", label: "Trending" },
  { key: "movers", label: "Biggest movers" },
  { key: "volume", label: "Highest volume" },
  { key: "closing", label: "Closing soon" },
];

function sortMarkets(list: Market[], key: SortKey): Market[] {
  const copy = [...list];
  switch (key) {
    case "trending":
      return copy.sort((a, b) => b.traders - a.traders || b.volumeContracts - a.volumeContracts);
    case "movers":
      return copy.sort((a, b) => Math.abs(change24hPts(b)) - Math.abs(change24hPts(a)));
    case "volume":
      return copy.sort((a, b) => (b.volumeKobo > a.volumeKobo ? 1 : b.volumeKobo < a.volumeKobo ? -1 : 0));
    case "closing":
      return copy.sort((a, b) => Date.parse(a.closesAt) - Date.parse(b.closesAt));
  }
}

export function MarketExplorer({ initialMarkets }: { initialMarkets?: ApiMarket[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryId | null>(null);
  const [sort, setSort] = useState<SortKey>("trending");
  const feed = usePoll("markets", () => api.markets(), { intervalMs: 15_000, initial: initialMarkets });

  const markets = useMemo(() => (feed.data ?? []).map(toMarket), [feed.data]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const m of markets) c[m.categoryId] = (c[m.categoryId] ?? 0) + 1;
    return c;
  }, [markets]);
  /** The two busiest open markets. */
  const featured = useMemo(
    () =>
      markets
        .filter((m) => m.status === "open")
        .sort((a, b) => (b.volumeKobo > a.volumeKobo ? 1 : b.volumeKobo < a.volumeKobo ? -1 : 0))
        .slice(0, 2),
    [markets],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = markets.filter(
      (m) =>
        (!category || m.categoryId === category) &&
        (!q || m.question.toLowerCase().includes(q) || m.ticker.toLowerCase().includes(q)),
    );
    return sortMarkets(filtered, sort);
  }, [markets, query, category, sort]);

  return (
    <>
      <section className="mb-8 flex flex-wrap items-end gap-8">
        <div className="min-w-0 flex-[1_1_520px]">
          <h1 className="mb-3 font-display text-4xl font-semibold leading-[1.08] tracking-tight sm:text-[44px]">
            Trade on the outcome of
            <br className="hidden sm:block" /> Nigeria’s biggest questions.
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-muted">
            Each contract pays ₦1,000 if it is right and ₦0 if it is wrong. Its price is the market’s probability.
          </p>
        </div>
        <label className="flex h-13 flex-[1_1_380px] items-center gap-2.5 rounded-xl border border-line-strong bg-surface px-4 text-muted focus-within:border-yes">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <span className="sr-only">Search markets</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${markets.length} markets`}
            className="flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted"
          />
        </label>
      </section>

      <nav aria-label="Categories" className="mb-9 grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5">
        {CATEGORIES.map((c) => {
          const active = category === c.id;
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={active}
              onClick={() => setCategory(active ? null : c.id)}
              className={`flex flex-col gap-4 rounded-xl border p-3.5 text-left transition-colors ${
                active ? "border-ink bg-ink text-on-ink" : "border-line bg-surface hover:border-line-strong"
              }`}
            >
              <span className={`grid size-8 place-items-center rounded-lg ${active ? "bg-on-ink/15 text-on-ink" : "bg-canvas text-brand"}`}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d={c.icon} />
                </svg>
              </span>
              <span className="text-[13px] font-semibold leading-snug">
                {c.name}
                <br />
                <span className={`num font-normal ${active ? "text-on-ink/75" : "text-muted"}`}>
                  {counts[c.id] ?? 0} {counts[c.id] === 1 ? "market" : "markets"}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {feed.error != null && feed.data === undefined && (
        <div className="mb-8">
          <ErrorNotice error={feed.error} onRetry={feed.reload} />
        </div>
      )}

      {!category && !query && featured.length > 0 && (
        <section aria-label="Featured markets" className="mb-10 grid grid-cols-[repeat(auto-fit,minmax(min(380px,100%),1fr))] gap-4">
          {featured.map((m) => (
            <FeaturedMarketCard key={m.slug} market={m} />
          ))}
        </section>
      )}

      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-display text-[22px] font-semibold">
          {category ? categoryName(category) : "All markets"}
        </h2>
        <div role="tablist" aria-label="Sort markets" className="flex flex-wrap gap-1 rounded-lg bg-sunken p-[3px] text-[13px]">
          {SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={sort === s.key}
              onClick={() => setSort(s.key)}
              className={`rounded-md px-3 py-1.5 ${sort === s.key ? "bg-surface font-semibold" : "text-muted hover:text-ink"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[860px] border-collapse">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-5 py-3.5 font-medium">Market</th>
              <th className="px-3 py-3.5 font-medium">Chance</th>
              <th className="px-3 py-3.5 font-medium">24h</th>
              <th className="px-3 py-3.5 font-medium">Volume</th>
              <th className="px-3 py-3.5 font-medium">Closes</th>
              <th className="px-5 py-3.5 text-right font-medium">Trade</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-muted">
                  {feed.loading ? "Loading markets…" : markets.length === 0 ? "No markets are listed yet." : "No markets match your search."}
                </td>
              </tr>
            )}
            {rows.map((m) => {
              const href = `/markets/${m.slug}`;
              return (
                <tr key={m.slug} className="border-t border-line-soft">
                  <td className="px-5 py-3.5">
                    <Link href={href} className="font-medium hover:text-brand">
                      {m.question}
                    </Link>
                    <div className="mt-0.5 text-xs text-muted">{categoryName(m.categoryId)}</div>
                  </td>
                  <td className="num px-3 py-3.5 font-semibold">{impliedPct(m)}%</td>
                  <td className="px-3 py-3.5">
                    <ChangeText pts={change24hPts(m)} />
                  </td>
                  <td className="num px-3 py-3.5">{formatNairaCompact(m.volumeKobo)}</td>
                  <td className="px-3 py-3.5 text-muted">{formatDateShort(m.closesAt)}</td>
                  <td className="whitespace-nowrap px-5 py-3.5 text-right">
                    <Link
                      href={`${href}?outcome=yes`}
                      className="num inline-block rounded-lg border border-yes-line bg-yes-tint px-3 py-2 font-semibold text-yes-ink hover:border-yes"
                    >
                      Yes ₦{bestYesAsk(m) ?? "—"}
                    </Link>
                    <Link
                      href={`${href}?outcome=no`}
                      className="num ml-1.5 inline-block rounded-lg border border-line-strong bg-canvas px-3 py-2 font-semibold text-no hover:border-no"
                    >
                      No ₦{bestNoAsk(m) ?? "—"}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
