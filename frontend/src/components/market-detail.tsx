"use client";

import Link from "next/link";
import { Suspense, useMemo } from "react";
import { api } from "@/lib/api";
import type { ApiMarket, ApiPricePoint } from "@/lib/api-types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { categoryName, change24hPts, historyToPoints, impliedPct, toMarket } from "@/lib/markets";
import { formatCount, formatNairaCompact } from "@/lib/money";
import { useSession } from "@/lib/session";
import { usePoll } from "@/lib/use-poll";
import { MyMarketActivity } from "./my-market-activity";
import { OrderBook } from "./order-book";
import { OrderTicket, OrderTicketSkeleton } from "./order-ticket";
import { PriceChart } from "./price-chart";
import { ChangeText } from "./probability-bar";
import { StatusPill } from "./ui";

const MARKET_POLL_MS = 5_000;
const HISTORY_POLL_MS = 60_000;

export function MarketDetail({ initialMarket, initialHistory }: { initialMarket: ApiMarket; initialHistory: ApiPricePoint[] }) {
  const slug = initialMarket.slug;
  const { version, bump } = useSession();
  // `version` changes after the user trades, so the book refreshes immediately.
  const live = usePoll(`market:${slug}`, () => api.market(slug), { intervalMs: MARKET_POLL_MS, initial: initialMarket, refresh: version });
  const hist = usePoll(`history:${slug}`, () => api.history(slug), { intervalMs: HISTORY_POLL_MS, initial: initialHistory, refresh: version });

  const market = useMemo(() => toMarket(live.data ?? initialMarket), [live.data, initialMarket]);
  const points = useMemo(() => historyToPoints(hist.data ?? initialHistory, market), [hist.data, initialHistory, market]);
  const pct = impliedPct(market);
  const change = change24hPts(market);

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-wrap items-start gap-6 px-6 pt-7 pb-12">
      <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
        <div>
          <nav aria-label="Breadcrumb" className="mb-2.5 text-[13px] text-muted">
            <Link href="/" className="hover:text-ink">
              Markets
            </Link>{" "}
            › {categoryName(market.categoryId)}
          </nav>
          <h1 className="mb-3.5 font-display text-3xl leading-tight font-semibold tracking-tight sm:text-[34px]">{market.question}</h1>
          <ul className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <li>
              <StatusPill status={market.status} />
            </li>
            <li className="rounded-full border border-line bg-surface px-2.5 py-1">Closes {formatDate(market.closesAt)}</li>
            <li className="num rounded-full border border-line bg-surface px-2.5 py-1">{formatNairaCompact(market.volumeKobo)} volume</li>
            <li className="num rounded-full border border-line bg-surface px-2.5 py-1">{formatCount(market.traders)} traders</li>
            <li className="num rounded-full border border-line bg-surface px-2.5 py-1">{formatCount(market.openInterest)} open interest</li>
          </ul>
          {live.error != null && (
            <p role="status" className="mt-3 text-xs text-brand-deep">
              Live updates paused — can’t reach the exchange. Showing the last prices received.
            </p>
          )}
        </div>

        <section aria-label="Price history" className="rounded-2xl border border-line bg-surface p-6">
          <div className="flex gap-8">
            <div>
              <div className="text-xs text-muted">Yes</div>
              <div className="num font-display text-4xl font-semibold text-yes">{pct}%</div>
              <div className="text-xs">
                <ChangeText pts={change} /> <span className="text-muted">pts in 24h</span>
              </div>
            </div>
            <div>
              <div className="text-xs text-muted">No</div>
              <div className="num font-display text-4xl font-semibold text-no">{100 - pct}%</div>
              <div className="text-xs">
                <ChangeText pts={-change} /> <span className="text-muted">pts in 24h</span>
              </div>
            </div>
          </div>
          <PriceChart history={points} />
          <p className="mt-2 text-xs text-muted">Last traded Yes price each hour. Prices refresh every few seconds.</p>
        </section>

        <OrderBook market={market} />

        <section className="rounded-2xl border border-line bg-surface px-6 py-2">
          <details open className="border-b border-line-soft py-4">
            <summary className="cursor-pointer font-display text-base font-semibold">Resolution rules</summary>
            <dl className="mt-3 grid gap-3 leading-relaxed text-body">
              <div>
                <dt className="font-semibold text-ink">Resolves Yes if</dt>
                <dd>{market.yesRule}</dd>
              </div>
              <div>
                <dt className="font-semibold text-ink">Resolves No if</dt>
                <dd>{market.noRule}</dd>
              </div>
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {market.sources.map((s) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-line px-3 py-2 text-[13px] font-medium text-yes-ink hover:border-yes"
                >
                  Source: {s.label} ↗
                </a>
              ))}
            </div>
          </details>
          <details className="py-4">
            <summary className="cursor-pointer font-display text-base font-semibold">About this market</summary>
            <p className="mt-3 leading-relaxed text-body">{market.description}</p>
            <dl className="num mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
              <dt className="text-muted">Ticker</dt>
              <dd>{market.ticker}</dd>
              <dt className="text-muted">Opened</dt>
              <dd>{formatDate(market.opensAt)}</dd>
              <dt className="text-muted">Trading closes</dt>
              <dd>{formatDateTime(market.closesAt)} WAT</dd>
              <dt className="text-muted">Resolution by</dt>
              <dd>{formatDate(market.resolvesBy)}</dd>
              <dt className="text-muted">Settlement</dt>
              <dd>₦{formatCount(market.settlementNaira)} virtual credits per winning contract</dd>
              <dt className="text-muted">Trading fee</dt>
              <dd>{(market.feeBps / 100).toFixed(2)}% of each side’s notional</dd>
              <dt className="text-muted">Position limit</dt>
              <dd>{formatCount(market.maxPosition)} contracts per outcome</dd>
            </dl>
          </details>
        </section>
      </div>

      <aside className="flex min-w-[300px] flex-[1_1_340px] flex-col gap-4 lg:sticky lg:top-6">
        <Suspense fallback={<OrderTicketSkeleton />}>
          <OrderTicket market={market} onPlaced={bump} />
        </Suspense>
        <MyMarketActivity market={market} />
      </aside>
    </main>
  );
}
