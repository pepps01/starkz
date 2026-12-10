import Link from "next/link";
import { bestNoAsk, bestYesAsk, categoryName, impliedPct, type Market } from "@/lib/markets";
import { formatCount, formatNairaCompact } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { ProbabilityBar } from "./probability-bar";

export function FeaturedMarketCard({ market }: { market: Market }) {
  const pct = impliedPct(market);
  const yes = bestYesAsk(market);
  const no = bestNoAsk(market);
  const href = `/markets/${market.slug}`;
  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-6">
      <div className="flex justify-between gap-4 text-xs text-muted">
        <span className="font-semibold text-brand">{categoryName(market.categoryId)}</span>
        <span>Closes {formatDate(market.closesAt)}</span>
      </div>
      <Link href={href} className="font-display text-[22px] font-semibold leading-tight tracking-tight hover:text-brand">
        {market.question}
      </Link>
      <div>
        <div className="mb-1.5 flex justify-between text-[13px] font-semibold">
          <span className="text-yes">
            Yes <span className="num">{pct}%</span>
          </span>
          <span className="text-no">
            No <span className="num">{100 - pct}%</span>
          </span>
        </div>
        <ProbabilityBar pct={pct} />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Link href={`${href}?outcome=yes`} className="num rounded-xl bg-yes px-3 py-3 text-center font-semibold text-white hover:bg-yes-ink">
          Buy Yes · ₦{yes ?? "—"}
        </Link>
        <Link href={`${href}?outcome=no`} className="num rounded-xl bg-no px-3 py-3 text-center font-semibold text-white hover:bg-no/85">
          Buy No · ₦{no ?? "—"}
        </Link>
      </div>
      <div className="num text-xs text-muted">
        {formatNairaCompact(market.volumeKobo)} volume · {formatCount(market.traders)} traders
      </div>
    </article>
  );
}
