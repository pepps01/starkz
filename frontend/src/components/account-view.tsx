"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/api-client";
import type { ApiTotpSetup } from "@/lib/api-types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { useSession } from "@/lib/session";
import { usePoll } from "@/lib/use-poll";
import { ThemeSwitcher } from "./theme-switcher";
import { Empty, inputCls, Panel, primaryBtn, secondaryBtn } from "./ui";

export function AccountView() {
  const { user, signOut } = useSession();
  const router = useRouter();
  if (!user) return null;
  return (
    <div className="flex flex-col gap-6">
      <Panel
        title="Profile"
        action={
          <button
            type="button"
            className={secondaryBtn}
            onClick={async () => {
              await signOut();
              router.push("/");
            }}
          >
            Log out
          </button>
        }
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-sm">
          <dt className="text-muted">Name</dt>
          <dd className="font-medium">{user.displayName}</dd>
          <dt className="text-muted">Email</dt>
          <dd>
            {user.email}{" "}
            {!user.emailVerified && <span className="ml-1 rounded-full bg-sunken px-2 py-0.5 text-xs text-muted">not verified</span>}
          </dd>
          <dt className="text-muted">Roles</dt>
          <dd className="capitalize">{user.roles.map((r) => r.replace(/_/g, " ")).join(", ") || "—"}</dd>
          <dt className="text-muted">Member since</dt>
          <dd>{formatDate(user.createdAt)}</dd>
        </dl>
      </Panel>
      <Panel title="Appearance">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">Choose light or dark, or follow your device setting.</p>
          <ThemeSwitcher />
        </div>
      </Panel>
      <TwoFactorPanel />
      <NotificationsPanel />
    </div>
  );
}

function TwoFactorPanel() {
  const { user, token, refreshUser } = useSession();
  const [setup, setSetup] = useState<ApiTotpSetup | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const codeId = useId();
  const enabled = user?.twoFactorEnabled ?? false;

  async function run(fn: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
      if (success) setDone(success);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const begin = () => run(async () => setSetup(await api.totpSetup(token!)));

  async function confirm(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      if (enabled) await api.totpDisable(token!, code);
      else await api.totpEnable(token!, code);
      setSetup(null);
      setCode("");
      await refreshUser();
    }, enabled ? "Two-factor authentication is off." : "Two-factor authentication is on.");
  }

  return (
    <Panel title="Two-factor authentication">
      <p className="mb-4 text-sm leading-relaxed text-muted">
        {enabled
          ? "On. You’ll be asked for a code from your authenticator app each time you log in."
          : "Off. Add a second step to logging in with an authenticator app such as Google Authenticator or 1Password."}
      </p>

      {!enabled && !setup && (
        <button type="button" onClick={begin} disabled={busy} className={secondaryBtn}>
          Set up two-factor authentication
        </button>
      )}

      {!enabled && setup && (
        <div className="mb-4 rounded-xl bg-canvas p-4 text-sm leading-relaxed">
          <p className="mb-2">
            1. In your authenticator app, add an account using this key{" "}
            <a href={setup.otpauthUri} className="font-semibold text-yes-ink underline">
              (or open it in the app)
            </a>
            :
          </p>
          <code className="num block break-all rounded-lg bg-surface px-3 py-2 text-base tracking-wider">{setup.secret}</code>
          <p className="mt-3">2. Enter the 6-digit code it shows to finish.</p>
        </div>
      )}

      {(enabled || setup) && (
        <form onSubmit={confirm} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={codeId} className="text-[13px] text-muted">
              {enabled ? "Code from your app, to turn it off" : "6-digit code"}
            </label>
            <input
              id={codeId}
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              className={`${inputCls} num w-40 tracking-[0.3em]`}
            />
          </div>
          <button type="submit" disabled={busy || code.length !== 6} className={enabled ? secondaryBtn : primaryBtn}>
            {enabled ? "Turn off" : "Turn on"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-brand-tint p-3 text-sm text-brand-deep">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="mt-3 rounded-xl bg-ok-tint p-3 text-sm text-ok">
          {done}
        </p>
      )}
    </Panel>
  );
}

function NotificationsPanel() {
  const { token, version } = useSession();
  const t = token!;
  const list = usePoll(`notes:${t}`, () => api.notifications(t), { intervalMs: 30_000, refresh: version });
  const unread = (list.data ?? []).filter((n) => !n.readAt).length;

  return (
    <Panel
      title={`Notifications${unread ? ` · ${unread} new` : ""}`}
      action={
        unread > 0 && (
          <button type="button" className="text-sm font-semibold text-yes-ink hover:underline" onClick={() => api.markNotificationsRead(t).then(list.reload)}>
            Mark all as read
          </button>
        )
      }
    >
      {list.loading ? (
        <Empty>Loading…</Empty>
      ) : (list.data ?? []).length === 0 ? (
        <Empty>Order fills, cancellations and market results will appear here.</Empty>
      ) : (
        <ul className="flex flex-col divide-y divide-line-soft">
          {list.data!.map((n) => (
            <li key={n.id} className="flex gap-3 py-3 text-sm">
              <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-brand"}`} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{n.title}</span>
                <span className="block text-muted">{n.body}</span>
              </span>
              <span className="num shrink-0 text-xs text-muted">{formatDateTime(n.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
