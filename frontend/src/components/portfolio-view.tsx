"use client";

import Link from "next/link";
import { useMemo } from "react";
import { api } from "@/lib/api";
import type { ApiMarket } from "@/lib/api-types";
import { formatDateTime } from "@/lib/dates";
import { STATUS_TEXT } from "@/lib/markets";
import { formatCount, formatNaira } from "@/lib/money";
import { useSession } from "@/lib/session";
import { usePoll } from "@/lib/use-poll";
import { OpenOrderRow } from "./my-market-activity";
import { Empty, ErrorNotice, Panel, Pnl, Stat } from "./ui";

const k = (v: number) => formatNaira(BigInt(v));

export function PortfolioView() {
  const { token, version, bump } = useSession();
  const t = token!;
  const opts = { intervalMs: 10_000, refresh: version };
  const wallet = usePoll(`wallet:${t}`, () => api.wallet(t), opts);
  const positions = usePoll(`positions:${t}`, () => api.positions(t), opts);
  const orders = usePoll(`orders:${t}`, () => api.orders(t, { openOnly: true }), opts);
  const fills = usePoll(`fills:${t}`, () => api.fills(t, 50), opts);
  const markets = usePoll("markets", () => api.markets(), { intervalMs: 60_000 });

  const byId = useMemo(() => new Map<string, ApiMarket>((markets.data ?? []).map((m) => [m.id, m])), [markets.data]);
  const open = positions.data?.open ?? [];
  const value = open.reduce((n, p) => n + (p.marketValueKobo ?? 0), 0);
  const unrealized = open.reduce((n, p) => n + (p.unrealizedPnlKobo ?? 0), 0);
  const realized = positions.data?.realizedPnlKobo ?? 0;
  const error = wallet.error ?? positions.error;

  return (
    <div className="flex flex-col gap-6">
      {error != null && <ErrorNotice error={error} onRetry={() => (wallet.reload(), positions.reload())} />}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        <Stat label="Available" value={wallet.data ? k(wallet.data.availableKobo) : "…"} />
        <Stat label="Reserved in orders" value={wallet.data ? k(wallet.data.reservedKobo) : "…"} />
        <Stat label="Positions value" value={positions.data ? k(value) : "…"} />
        <Stat label="Unrealised P&L" value={positions.data ? `${unrealized > 0 ? "+" : ""}${k(unrealized)}` : "…"} tone={unrealized > 0 ? "pos" : unrealized < 0 ? "neg" : undefined} />
        <Stat label="Realised P&L" value={positions.data ? `${realized > 0 ? "+" : ""}${k(realized)}` : "…"} tone={realized > 0 ? "pos" : realized < 0 ? "neg" : undefined} />
      </div>

      <Panel title="Open positions">
        {positions.loading ? (
          <Empty>Loading…</Empty>
        ) : open.length === 0 ? (
          <Empty>
            No open positions yet. <Link href="/" className="font-semibold text-ink underline">Find a market</Link> to trade.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="num w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Market</th>
                  <th className="px-3 py-2 font-medium">Side</th>
                  <th className="px-3 py-2 text-right font-medium">Contracts</th>
                  <th className="px-3 py-2 text-right font-medium">Avg price</th>
                  <th className="px-3 py-2 text-right font-medium">Last</th>
                  <th className="px-3 py-2 text-right font-medium">Value</th>
                  <th className="py-2 pl-3 text-right font-medium">Unrealised</th>
                </tr>
              </thead>
              <tbody>
                {open.map((p) => (
                  <tr key={`${p.marketId}:${p.outcome}`} className="border-t border-line-soft">
                    <td className="max-w-[340px] py-3 pr-3">
                      <Link href={`/markets/${p.slug}`} className="font-sans font-medium hover:text-brand">
                        {p.question}
                      </Link>
                      {p.marketStatus !== "open" && <div className="text-xs text-muted">{STATUS_TEXT[p.marketStatus]}</div>}
                    </td>
                    <td className={`px-3 py-3 font-semibold ${p.outcome === "yes" ? "text-yes-ink" : "text-no"}`}>{p.outcome === "yes" ? "Yes" : "No"}</td>
                    <td className="px-3 py-3 text-right">
                      {formatCount(p.quantity)}
                      {p.reservedForSale > 0 && <div className="text-xs text-muted">{formatCount(p.reservedForSale)} listed</div>}
                    </td>
                    <td className="px-3 py-3 text-right">{k(p.avgPriceKobo)}</td>
                    <td className="px-3 py-3 text-right">{p.markPriceKobo != null ? k(p.markPriceKobo) : "—"}</td>
                    <td className="px-3 py-3 text-right">{p.marketValueKobo != null ? k(p.marketValueKobo) : "—"}</td>
                    <td className="py-3 pl-3 text-right">
                      <Pnl kobo={p.unrealizedPnlKobo} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Open orders">
          {orders.loading ? (
            <Empty>Loading…</Empty>
          ) : (orders.data ?? []).length === 0 ? (
            <Empty>No resting orders.</Empty>
          ) : (
            <ul className="flex flex-col divide-y divide-line-soft">
              {orders.data!.map((o) => (
                <OpenOrderRow key={o.id} order={o} token={t} onCancelled={bump} label={byId.get(o.marketId)?.question} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Settled markets">
          {(positions.data?.settled ?? []).length === 0 ? (
            <Empty>Markets you held when they resolved will appear here.</Empty>
          ) : (
            <ul className="flex flex-col divide-y divide-line-soft">
              {positions.data!.settled.map((s) => (
                <li key={s.marketId} className="flex items-center gap-3 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <Link href={`/markets/${s.slug}`} className="font-medium hover:text-brand">
                      {s.question}
                    </Link>
                    <span className="block text-xs text-muted">{STATUS_TEXT[s.status]}</span>
                  </span>
                  <Pnl kobo={s.realizedPnlKobo} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Recent trades">
        {fills.loading ? (
          <Empty>Loading…</Empty>
        ) : (fills.data ?? []).length === 0 ? (
          <Empty>Your fills will appear here once an order matches.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="num w-full min-w-[680px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Time (WAT)</th>
                  <th className="px-3 py-2 font-medium">Market</th>
                  <th className="px-3 py-2 font-medium">Trade</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Fee</th>
                  <th className="py-2 pl-3 text-right font-medium">Role</th>
                </tr>
              </thead>
              <tbody>
                {fills.data!.map((f) => {
                  const m = byId.get(f.marketId);
                  return (
                    <tr key={f.id} className="border-t border-line-soft">
                      <td className="whitespace-nowrap py-2.5 pr-3 text-muted">{formatDateTime(f.createdAt)}</td>
                      <td className="max-w-[300px] truncate px-3 py-2.5 font-sans">
                        {m ? <Link href={`/markets/${m.slug}`} className="hover:text-brand">{m.question}</Link> : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="capitalize">{f.action}</span> {formatCount(f.quantity)} {f.outcome === "yes" ? "Yes" : "No"}
                      </td>
                      <td className="px-3 py-2.5 text-right">{k(f.priceKobo)}</td>
                      <td className="px-3 py-2.5 text-right">{k(f.feeKobo)}</td>
                      <td className="py-2.5 pl-3 text-right text-muted">{f.isTaker ? "Taker" : "Maker"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
