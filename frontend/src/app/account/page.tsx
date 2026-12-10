import type { Metadata } from "next";
import { AccountView } from "@/components/account-view";
import { PageTitle, RequireSession } from "@/components/ui";

export const metadata: Metadata = { title: "Account" };

export default function AccountPage() {
  return (
    <main className="mx-auto w-full max-w-4xl px-6 py-10">
      <PageTitle>Account</PageTitle>
      <RequireSession title="account">
        <AccountView />
      </RequireSession>
    </main>
  );
}
