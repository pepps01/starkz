"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { errorMessage, newClientOrderId } from "@/lib/api-client";
import type { ApiPlaceOrderResult } from "@/lib/api-types";
import { bestNoAsk, bestYesAsk, isTradable, STATUS_TEXT, type Market } from "@/lib/markets";
import { formatCount, formatNaira } from "@/lib/money";
import { complementPrice, quoteMarketOrder, quoteOrder, type Outcome, type Side, type TakeLevel } from "@/lib/pricing";
import { useSession } from "@/lib/session";

type OrderType = "limit" | "market";

/** Levels a marketable order would take, best first. */
function takeLevels(m: Market, side: Side, outcome: Outcome): TakeLevel[] {
  if (side === "buy") {
    // Buying YES takes resting NO bids (and vice versa) at the complement price.
    const opposite = outcome === "yes" ? m.noBids : m.yesBids;
    return opposite.map((l) => ({ priceNaira: complementPrice(l.priceNaira, m.settlementNaira), contracts: l.contracts }));
  }
  return outcome === "yes" ? m.yesBids : m.noBids;
}

function touchPrice(m: Market, side: Side, outcome: Outcome): number | null {
  if (side === "buy") return outcome === "yes" ? bestYesAsk(m) : bestNoAsk(m);
  return (outcome === "yes" ? m.yesBids : m.noBids)[0]?.priceNaira ?? null;
}

type Submit =
  | { state: "idle" }
  | { state: "sending" }
  | { state: "done"; result: ApiPlaceOrderResult }
  | { state: "error"; message: string };

export function OrderTicket({ market, onPlaced }: { market: Market; onPlaced?: () => void }) {
  const search = useSearchParams();
  const pathname = usePathname();
  const { status, token } = useSession();
  const initialOutcome: Outcome = search.get("outcome") === "no" ? "no" : "yes";
  const yesAsk = bestYesAsk(market);
  const noAsk = bestNoAsk(market);
  const half = Math.round(market.settlementNaira / 2);

  const [side, setSide] = useState<Side>("buy");
  const [outcome, setOutcome] = useState<Outcome>(initialOutcome);
  const [type, setType] = useState<OrderType>("limit");
  const [qtyText, setQtyText] = useState("10");
  const [priceText, setPriceText] = useState(String((initialOutcome === "yes" ? yesAsk : noAsk) ?? half));
  const [submit, setSubmit] = useState<Submit>({ state: "idle" });
  const clientOrderId = useRef("");
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = { qty: useId(), price: useId() };

  const qty = Number(qtyText);
  const price = Number(priceText);
  const tradable = isTradable(market);
  const result = useMemo(() => {
    const opts = { feeBps: market.feeBps, settlementNaira: market.settlementNaira };
    if (type === "market") {
      const r = quoteMarketOrder({ side, levels: takeLevels(market, side, outcome), contracts: qty, ...opts });
      return r.ok
        ? { ok: true as const, quote: r.quote, note: r.unfilled > 0 ? `${formatCount(r.unfilled)} contracts exceed visible liquidity and would be cancelled.` : null }
        : r;
    }
    const r = quoteOrder({ side, priceNaira: price, contracts: qty, ...opts });
    return r.ok ? { ...r, note: null } : r;
  }, [type, side, outcome, qty, price, market]);

  /** Re-seed the limit price at the touch (best ask to buy, best bid to sell). */
  function select(nextSide: Side, nextOutcome: Outcome) {
    setSide(nextSide);
    setOutcome(nextOutcome);
    const p = touchPrice(market, nextSide, nextOutcome);
    if (p) setPriceText(String(p));
  }

  function step(delta: number) {
    setQtyText(String(Math.max(1, (Number.isInteger(qty) ? qty : 0) + delta)));
  }

  function openReview() {
    clientOrderId.current = newClientOrderId(); // one key per review, so a double-click can't place twice
    setSubmit({ state: "idle" });
    dialog.current?.showModal();
  }

  async function place() {
    if (!token || !result.ok) return;
    setSubmit({ state: "sending" });
    try {
      const res = await api.placeOrder(token, market.slug, {
        clientOrderId: clientOrderId.current,
        action: side,
        outcome,
        type,
        priceKobo: type === "limit" ? price * 100 : 0,
        quantity: qty,
      });
      setSubmit({ state: "done", result: res });
      onPlaced?.();
    } catch (e) {
      setSubmit({ state: "error", message: errorMessage(e) });
    }
  }

  const outcomeLabel = outcome === "yes" ? "Yes" : "No";

  let cta: ReactNode;
  if (!tradable) {
    cta = (
      <button type="button" disabled className="h-13.5 rounded-xl bg-brand text-base font-semibold text-white opacity-40">
        {market.status === "open" ? "Trading closed" : STATUS_TEXT[market.status]}
      </button>
    );
  } else if (status === "signedOut") {
    cta = (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        className="grid h-13.5 place-items-center rounded-xl bg-ink text-base font-semibold text-on-ink hover:bg-ink-hover"
      >
        Log in to trade
      </Link>
    );
  } else {
    cta = (
      <button
        type="button"
        disabled={!result.ok || status !== "signedIn"}
        onClick={openReview}
        className="h-13.5 rounded-xl bg-brand text-base font-semibold text-white hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-40"
      >
        Review order
      </button>
    );
  }

  return (
    <section
      aria-label="Order ticket"
      className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 shadow-[0_8px_24px_rgba(29,30,32,0.06)]"
    >
      <div className="flex items-end gap-5 border-b border-line-soft">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            onClick={() => select(s, outcome)}
            className={`pb-3 capitalize ${side === s ? "font-semibold shadow-[inset_0_-2px_0_var(--color-ink)]" : "text-muted hover:text-ink"}`}
          >
            {s}
          </button>
        ))}
        <label className="mb-2 ml-auto flex items-center gap-1 text-[13px] text-muted">
          <span className="sr-only">Order type</span>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as OrderType)}
            className="rounded-md bg-transparent py-1 font-medium text-ink outline-none"
          >
            <option value="limit">Limit</option>
            <option value="market">Market</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Outcome">
        <button
          type="button"
          aria-pressed={outcome === "yes"}
          onClick={() => select(side, "yes")}
          className={`num h-13 rounded-xl text-[15px] font-semibold ${
            outcome === "yes" ? "bg-yes text-white" : "border border-line-strong bg-canvas text-yes-ink"
          }`}
        >
          Yes ₦{yesAsk ?? "—"}
        </button>
        <button
          type="button"
          aria-pressed={outcome === "no"}
          onClick={() => select(side, "no")}
          className={`num h-13 rounded-xl text-[15px] font-semibold ${
            outcome === "no" ? "bg-no text-white" : "border border-line-strong bg-canvas text-no"
          }`}
        >
          No ₦{noAsk ?? "—"}
        </button>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.qty} className="text-[13px] text-muted">
          Contracts
        </label>
        <div className="flex h-13 items-center rounded-xl border border-line-strong focus-within:border-yes">
          <button type="button" aria-label="Decrease contracts" onClick={() => step(-10)} className="h-full w-13 text-xl text-muted">
            −
          </button>
          <input
            id={ids.qty}
            inputMode="numeric"
            value={qtyText}
            onChange={(e) => setQtyText(e.target.value.replace(/[^0-9]/g, ""))}
            className="num min-w-0 flex-1 bg-transparent text-center text-xl font-semibold outline-none"
          />
          <button type="button" aria-label="Increase contracts" onClick={() => step(10)} className="h-full w-13 text-xl text-muted">
            +
          </button>
        </div>
      </div>

      {type === "limit" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.price} className="text-[13px] text-muted">
            Limit price per contract (₦1–₦{market.settlementNaira - 1})
          </label>
          <div className="flex h-12 items-center gap-1 rounded-xl border border-line-strong px-3.5 focus-within:border-yes">
            <span className="text-muted">₦</span>
            <input
              id={ids.price}
              inputMode="numeric"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value.replace(/[^0-9]/g, ""))}
              className="num min-w-0 flex-1 bg-transparent text-base outline-none"
            />
            <span className="text-xs text-muted">
              {Number.isInteger(price) && price > 0 ? `${Math.round((price / market.settlementNaira) * 100)}% implied` : ""}
            </span>
          </div>
        </div>
      )}

      {result.ok ? (
        <dl className="num grid grid-cols-[1fr_auto] gap-2.5 rounded-xl bg-canvas p-4 text-sm">
          <dt className="text-muted">{side === "buy" ? "Cost" : "Proceeds"}</dt>
          <dd>{formatNaira(result.quote.notional)}</dd>
          <dt className="text-muted">Trading fee ({(market.feeBps / 100).toFixed(2)}%)</dt>
          <dd>{formatNaira(result.quote.fee)}</dd>
          <dt className="text-muted">{side === "buy" ? "You pay" : "You receive"}</dt>
          <dd className="font-semibold">{formatNaira(result.quote.total)}</dd>
          {side === "buy" && (
            <>
              <dt className="border-t border-line pt-2.5 text-muted">If {outcomeLabel} wins you get</dt>
              <dd className="border-t border-line pt-2.5 font-bold text-yes-ink">{formatNaira(result.quote.payoutIfWin)}</dd>
              <dt className="text-muted">Max profit</dt>
              <dd className="text-yes-ink">{formatNaira(result.quote.maxProfit)}</dd>
            </>
          )}
          {result.note && <p className="col-span-2 text-xs text-brand-deep">{result.note}</p>}
        </dl>
      ) : (
        <p role="alert" className="rounded-xl bg-brand-tint p-4 text-sm text-brand-deep">
          {result.error}
        </p>
      )}

      {cta}
      <p className="text-xs leading-relaxed text-muted">
        Prices are a preview. The exchange recalculates every order, reserves funds until it fills or is cancelled, and matches by
        price, then time.{type === "market" && side === "buy" && " A market buy briefly reserves the maximum price; anything unused is released at once."}
      </p>

      <dialog ref={dialog} aria-labelledby="review-title" className="m-auto w-[min(420px,calc(100%-32px))] rounded-2xl bg-surface p-0 text-ink backdrop:bg-black/50">
        <div className="flex flex-col gap-4 p-6">
          <h2 id="review-title" className="font-display text-xl font-semibold">
            {submit.state === "done" ? "Order placed" : "Review order"}
          </h2>
          {result.ok && submit.state !== "done" && (
            <p className="num text-[15px] leading-relaxed">
              <span className="capitalize">{side}</span> {formatCount(qty)} {outcomeLabel} {type === "limit" ? `at ₦${price} limit` : "at market"} ·{" "}
              {side === "buy" ? "pay about" : "receive about"} <b>{formatNaira(result.quote.total)}</b>
            </p>
          )}
          {submit.state === "done" && <OrderOutcome result={submit.result} />}
          {submit.state === "error" && (
            <p role="alert" className="rounded-xl bg-brand-tint p-3.5 text-[13px] leading-relaxed text-brand-deep">
              {submit.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-xl border border-line-strong px-4 py-2.5 font-semibold"
            >
              {submit.state === "done" ? "Done" : "Cancel"}
            </button>
            {submit.state !== "done" && (
              <button
                type="button"
                onClick={place}
                disabled={submit.state === "sending" || !result.ok}
                className="rounded-xl bg-brand px-4 py-2.5 font-semibold text-white hover:bg-brand-deep disabled:opacity-40"
              >
                {submit.state === "sending" ? "Placing…" : "Place order"}
              </button>
            )}
          </div>
        </div>
      </dialog>
    </section>
  );
}

function OrderOutcome({ result }: { result: ApiPlaceOrderResult }) {
  const { order, fills } = result;
  const filled = fills.reduce((n, f) => n + f.quantity, 0);
  const notional = fills.reduce((n, f) => n + f.priceKobo * f.quantity, 0);
  const fees = fills.reduce((n, f) => n + f.feeKobo, 0);
  const remaining = order.quantity - order.filledQuantity;
  const outcome = order.outcome === "yes" ? "Yes" : "No";
  return (
    <div className="num flex flex-col gap-2 rounded-xl bg-canvas p-4 text-sm leading-relaxed">
      {filled > 0 ? (
        <p>
          <b>
            {order.action === "buy" ? "Bought" : "Sold"} {formatCount(filled)} {outcome}
          </b>{" "}
          at an average of {formatNaira(BigInt(Math.round(notional / filled)))} · fee {formatNaira(BigInt(fees))}
        </p>
      ) : (
        <p>No contracts matched straight away.</p>
      )}
      {order.status === "open" || order.status === "partially_filled" ? (
        <p className="text-muted">
          {formatCount(remaining)} contracts are resting on the book at ₦{order.limitPriceKobo / 100}. Funds stay reserved until the
          order fills or you cancel it.
        </p>
      ) : order.status === "cancelled" && remaining > 0 ? (
        <p className="text-muted">{formatCount(remaining)} contracts could not fill and were cancelled{order.cancelReason ? ` (${order.cancelReason})` : ""}.</p>
      ) : null}
      {result.duplicate && <p className="text-muted">This order was already placed; nothing new was sent.</p>}
    </div>
  );
}

export function OrderTicketSkeleton() {
  return <div aria-hidden="true" className="h-[560px] animate-pulse rounded-2xl border border-line bg-surface" />;
}
