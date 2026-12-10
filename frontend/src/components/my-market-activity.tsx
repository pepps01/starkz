"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import type { ApiOrder } from "@/lib/api-types";
import type { Market } from "@/lib/markets";
import { formatCount, formatNaira } from "@/lib/money";
import { useSession } from "@/lib/session";
import { usePoll } from "@/lib/use-poll";
import { Pnl } from "./ui";

/** The signed-in user's position and resting orders in one market. */
export function MyMarketActivity({ market }: { market: Market }) {
  const { token, version, bump } = useSession();
  const key = token ? `${token}:${market.id}` : null;
  const positions = usePoll(key && `pos:${key}`, () => api.positions(token!), { intervalMs: 10_000, refresh: version });
  const orders = usePoll(key && `orders:${key}`, () => api.orders(token!, { openOnly: true }), { intervalMs: 10_000, refresh: version });

  if (!token) return null;
  const mine = (positions.data?.open ?? []).filter((p) => p.marketId === market.id);
  const open = (orders.data ?? []).filter((o) => o.marketId === market.id);
  if (mine.length === 0 && open.length === 0) return null;

  return (
    <section aria-label="Your activity in this market" className="rounded-2xl border border-line bg-surface p-5">
      <h2 className="mb-3 font-display text-base font-semibold">Your activity</h2>
      {mine.length > 0 && (
        <ul className="mb-3 flex flex-col gap-2">
          {mine.map((p) => (
            <li key={p.outcome} className="num grid grid-cols-[1fr_auto] gap-x-3 rounded-xl bg-canvas p-3 text-sm">
              <span className="font-semibold">
                {formatCount(p.quantity)} {p.outcome === "yes" ? "Yes" : "No"}
              </span>
              <Pnl kobo={p.unrealizedPnlKobo} />
              <span className="text-xs text-muted">avg {formatNaira(BigInt(p.avgPriceKobo))}</span>
              <span className="text-right text-xs text-muted">
                {p.marketValueKobo != null ? `worth ${formatNaira(BigInt(p.marketValueKobo))}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <>
          <h3 className="mb-1.5 text-xs font-semibold text-muted">Open orders</h3>
          <ul className="flex flex-col divide-y divide-line-soft">
            {open.map((o) => (
              <OpenOrderRow key={o.id} order={o} token={token} onCancelled={bump} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function OpenOrderRow({ order, token, onCancelled, label }: { order: ApiOrder; token: string; onCancelled: () => void; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await api.cancelOrder(token, order.id);
      onCancelled();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <li className="num flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <span className="min-w-0 flex-1">
        {label && <span className="block truncate text-xs text-muted">{label}</span>}
        <span className="capitalize">{order.action}</span> {order.outcome === "yes" ? "Yes" : "No"} ·{" "}
        {formatCount(order.filledQuantity)}/{formatCount(order.quantity)} @ ₦{order.limitPriceKobo / 100}
      </span>
      <button
        type="button"
        onClick={cancel}
        disabled={busy}
        className="rounded-lg border border-line-strong px-2.5 py-1 text-xs font-semibold hover:border-brand hover:text-brand disabled:opacity-40"
      >
        {busy ? "Cancelling…" : "Cancel"}
      </button>
      {error && <span role="alert" className="w-full text-xs text-brand-deep">{error}</span>}
    </li>
  );
}
