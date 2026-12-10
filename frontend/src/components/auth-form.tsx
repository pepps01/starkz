"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { errorMessage, isApiError } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { inputCls, primaryBtn } from "./ui";

type Mode = "login" | "register";

/** Only same-site paths are allowed as a post-login destination. */
function safeNext(v: string | null): string {
  return v && v.startsWith("/") && !v.startsWith("//") ? v : "/";
}

export function AuthForm() {
  const search = useSearchParams();
  const router = useRouter();
  const { status, signIn } = useSession();
  const next = safeNext(search.get("next"));
  const [mode, setMode] = useState<Mode>(search.get("mode") === "register" ? "register" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { email: useId(), password: useId(), name: useId(), totp: useId() };

  useEffect(() => {
    if (status === "signedIn") router.replace(next);
  }, [status, next, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session =
        mode === "register"
          ? await api.register({ email, password, displayName: name })
          : await api.login({ email, password, totpCode: needTotp ? totp.trim() : "" });
      signIn(session); // the effect above redirects
    } catch (err) {
      if (isApiError(err, "totp_required")) {
        setNeedTotp(true);
        setError(null);
      } else {
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  }

  function switchMode(m: Mode) {
    setMode(m);
    setError(null);
    setNeedTotp(false);
  }

  return (
    <div className="rounded-2xl border border-line bg-surface p-7">
      <div role="tablist" aria-label="Log in or sign up" className="mb-6 grid grid-cols-2 gap-1 rounded-lg bg-sunken p-[3px] text-sm">
        {(["login", "register"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => switchMode(m)}
            className={`rounded-md py-2 ${mode === m ? "bg-surface font-semibold" : "text-muted hover:text-ink"}`}
          >
            {m === "login" ? "Log in" : "Create account"}
          </button>
        ))}
      </div>

      <h1 className="mb-1 font-display text-2xl font-semibold tracking-tight">
        {mode === "login" ? "Welcome back" : "Start with ₦250,000 of virtual credits"}
      </h1>
      <p className="mb-6 text-sm leading-relaxed text-muted">
        {mode === "login"
          ? "Log in to trade, track your positions and manage your wallet."
          : "Practise trading on real-world events. Credits have no cash value and can’t be withdrawn."}
      </p>

      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {mode === "register" && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.name} className="text-[13px] text-muted">
              Display name
            </label>
            <input id={ids.name} required maxLength={60} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.email} className="text-[13px] text-muted">
            Email
          </label>
          <input id={ids.email} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.password} className="text-[13px] text-muted">
            Password{mode === "register" && " (at least 10 characters)"}
          </label>
          <input
            id={ids.password}
            type="password"
            required
            minLength={mode === "register" ? 10 : undefined}
            maxLength={128}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputCls}
          />
        </div>
        {needTotp && mode === "login" && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.totp} className="text-[13px] text-muted">
              6-digit code from your authenticator app
            </label>
            <input
              id={ids.totp}
              required
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))}
              className={`${inputCls} num tracking-[0.3em]`}
            />
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-brand-tint p-3.5 text-sm text-brand-deep">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy ? "Please wait…" : mode === "login" ? (needTotp ? "Verify and log in" : "Log in") : "Create account"}
        </button>
      </form>
      <p className="mt-6 text-xs leading-relaxed text-muted">
        Starz is in demo mode. By continuing you accept that all balances are virtual and that no real money is deposited, traded
        or withdrawn. <Link href="/" className="underline hover:text-ink">Browse markets</Link> without an account.
      </p>
    </div>
  );
}
