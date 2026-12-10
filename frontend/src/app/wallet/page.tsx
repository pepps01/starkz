import type { Metadata } from "next";
import { PageTitle, RequireSession } from "@/components/ui";
import { WalletView } from "@/components/wallet-view";

export const metadata: Metadata = { title: "Wallet" };

export default function WalletPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-10">
      <PageTitle sub="Your virtual-credit balance and every movement of it, straight from the exchange ledger.">Wallet</PageTitle>
      <RequireSession title="wallet">
        <WalletView />
      </RequireSession>
    </main>
  );
}
