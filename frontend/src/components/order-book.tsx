import { bestNoAsk, bestYesAsk, type BookLevel, type Market } from "@/lib/markets";
import { formatCount } from "@/lib/money";

function Ladder({ title, levels, tone }: { title: string; levels: BookLevel[]; tone: "yes" | "no" }) {
  const max = Math.max(1, ...levels.map((l) => l.contracts));
  return (
    <div>
      <div className="grid grid-cols-2 px-2 pb-2 text-xs text-muted">
        <span>{title}</span>
        <span className="text-right">Contracts</span>
      </div>
      {levels.length === 0 ? (
        <p className="rounded-md bg-canvas px-2 py-3 text-center text-xs text-muted">No resting bids</p>
      ) : (
        <ul>
          {levels.map((l) => (
            <li key={l.priceNaira} className="num relative mb-0.5 grid grid-cols-2 rounded-md px-2 py-[7px]">
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 rounded-md ${tone === "yes" ? "bg-yes-tint" : "bg-no-tint"}`}
                style={{ width: `${(l.contracts / max) * 100}%` }}
              />
              <span className={`relative font-semibold ${tone === "yes" ? "text-yes-ink" : "text-no"}`}>₦{l.priceNaira}</span>
              <span className="relative text-right">{formatCount(l.contracts)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function OrderBook({ market }: { market: Market }) {
  const yesAsk = bestYesAsk(market);
  const noAsk = bestNoAsk(market);
  const spread = yesAsk !== null && market.yesBids[0] ? yesAsk - market.yesBids[0].priceNaira : null;
  return (
    <section aria-labelledby="book-heading" className="rounded-2xl border border-line bg-surface p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="book-heading" className="font-display text-lg font-semibold">
          Order book
        </h2>
        <span className="num text-[13px] text-muted">
          Yes ask ₦{yesAsk ?? "—"} · No ask ₦{noAsk ?? "—"}
          {spread !== null && <> · Spread ₦{spread}</>}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Ladder title="Bids to buy Yes" levels={market.yesBids} tone="yes" />
        <Ladder title="Bids to buy No" levels={market.noBids} tone="no" />
      </div>
      <p className="mt-3.5 text-xs leading-relaxed text-muted">
        A Yes bid and a No bid whose prices add up to ₦{formatCount(market.settlementNaira)} match each other and together fund one
        contract. You always trade with another person, never with Starz.
      </p>
    </section>
  );
}
