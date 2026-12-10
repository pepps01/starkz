"use client";

import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { formatNaira } from "@/lib/money";
import { useSession } from "@/lib/session";
import { usePoll } from "@/lib/use-poll";
import { Empty, ErrorNotice, Panel, Stat } from "./ui";

const k = (v: number) => formatNaira(BigInt(v));

const KIND_LABEL: Record<string, string> = {
  demo_grant: "Welcome credits",
  order_reserve: "Reserved for order",
  order_release: "Released from order",
  sale_proceeds: "Sale proceeds",
  settlement: "Settlement payout",
};

function kindLabel(kind: string) {
  return KIND_LABEL[kind] ?? kind.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function WalletView() {
  const { token, version } = useSession();
  const t = token!;
  const wallet = usePoll(`wallet:${t}`, () => api.wallet(t), { intervalMs: 15_000, refresh: version });
  const txns = usePoll(`txns:${t}`, () => api.walletTransactions(t, 200), { intervalMs: 30_000, refresh: version });
  const w = wallet.data;

  return (
    <div className="flex flex-col gap-6">
      {wallet.error != null && <ErrorNotice error={wallet.error} onRetry={wallet.reload} />}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        <Stat label="Available to trade" value={w ? k(w.availableKobo) : "…"} />
        <Stat label="Reserved in open orders" value={w ? k(w.reservedKobo) : "…"} />
        <Stat label="Total" value={w ? k(w.availableKobo + w.reservedKobo) : "…"} />
      </div>

      <div className="rounded-2xl border border-brand/20 bg-brand-tint p-5 text-sm leading-relaxed text-brand-deep">
        <p className="font-semibold">Deposits and withdrawals are switched off</p>
        <p className="mt-1">
          {w?.note ?? "Virtual credits only. Real-money deposits and withdrawals are disabled pending regulatory approval."} Credits
          have no cash value.
        </p>
      </div>

      <Panel title="Transactions">
        {txns.loading ? (
          <Empty>Loading…</Empty>
        ) : txns.error != null && !txns.data ? (
          <ErrorNotice error={txns.error} onRetry={txns.reload} />
        ) : (txns.data ?? []).length === 0 ? (
          <Empty>No transactions yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="num w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Time (WAT)</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Details</th>
                  <th className="py-2 pl-3 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {txns.data!.map((x) => (
                  <tr key={x.id} className="border-t border-line-soft">
                    <td className="whitespace-nowrap py-2.5 pr-3 text-muted">{formatDateTime(x.createdAt)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-sans font-medium">{kindLabel(x.kind)}</td>
                    <td className="px-3 py-2.5 font-sans text-muted">{x.description}</td>
                    <td className={`whitespace-nowrap py-2.5 pl-3 text-right font-medium ${x.amountKobo > 0 ? "text-ok" : ""}`}>
                      {x.amountKobo > 0 ? "+" : ""}
                      {k(x.amountKobo)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
