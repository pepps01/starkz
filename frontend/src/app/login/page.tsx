import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <main className="mx-auto w-full max-w-md px-6 py-14">
      <Suspense fallback={<div aria-hidden="true" className="h-[480px] animate-pulse rounded-2xl border border-line bg-surface" />}>
        <AuthForm />
      </Suspense>
    </main>
  );
}
