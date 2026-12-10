import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { TabScreen } from '@/components/screen';
import { Card, Empty, ErrorBox, Pnl, SectionTitle, SignInPrompt, T } from '@/components/ui';
import { F, R } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/api-client';
import type { ApiMarket, ApiOrder } from '@/lib/api-types';
import { formatDateTime } from '@/lib/dates';
import { STATUS_TEXT } from '@/lib/markets';
import { formatCount, formatNaira } from '@/lib/money';
import { useSession } from '@/lib/session';
import { usePoll } from '@/lib/use-poll';

const k = (v: number) => formatNaira(BigInt(v));

export default function PortfolioScreen() {
  const { status } = useSession();
  if (status !== 'signedIn') {
    return <TabScreen title="Portfolio">{status === 'signedOut' && <SignInPrompt what="portfolio" />}</TabScreen>;
  }
  return <Portfolio />;
}

function Portfolio() {
  const { C } = useTheme();
  const styles = useStyles();
  const { token, version, bump } = useSession();
  const t = token!;
  const opts = { intervalMs: 10_000, refresh: version };
  const wallet = usePoll(`wallet:${t}`, () => api.wallet(t), opts);
  const positions = usePoll(`positions:${t}`, () => api.positions(t), opts);
  const orders = usePoll(`orders:${t}`, () => api.orders(t, { openOnly: true }), opts);
  const fills = usePoll(`fills:${t}`, () => api.fills(t, 30), opts);
  const markets = usePoll('markets', () => api.markets(), { intervalMs: 60_000 });
  const byId = useMemo(() => new Map<string, ApiMarket>((markets.data ?? []).map((m) => [m.id, m])), [markets.data]);

  const open = positions.data?.open ?? [];
  const value = open.reduce((n, p) => n + (p.marketValueKobo ?? 0), 0);
  const unrealized = open.reduce((n, p) => n + (p.unrealizedPnlKobo ?? 0), 0);
  const refresh = () => {
    wallet.reload();
    positions.reload();
    orders.reload();
    fills.reload();
  };

  return (
    <TabScreen title="Portfolio" onRefresh={refresh}>
      {(wallet.error ?? positions.error) != null && <ErrorBox error={wallet.error ?? positions.error} onRetry={refresh} />}

      <View style={styles.hero}>
        <T style={styles.heroLabel}>Portfolio value</T>
        <T num style={styles.heroValue}>{wallet.data && positions.data ? k(wallet.data.availableKobo + wallet.data.reservedKobo + value) : '…'}</T>
        <View style={styles.heroRow}>
          <HeroStat label="Available" value={wallet.data ? k(wallet.data.availableKobo) : '…'} />
          <HeroStat label="In positions" value={positions.data ? k(value) : '…'} />
        </View>
        <View style={styles.heroRow}>
          <HeroStat label="Unrealised P&L" value={positions.data ? `${unrealized > 0 ? '+' : ''}${k(unrealized)}` : '…'} tone={unrealized} />
          <HeroStat label="Realised P&L" value={positions.data ? `${positions.data.realizedPnlKobo > 0 ? '+' : ''}${k(positions.data.realizedPnlKobo)}` : '…'} tone={positions.data?.realizedPnlKobo} />
        </View>
      </View>

      <SectionTitle>Open positions</SectionTitle>
      {positions.loading ? (
        <Empty>Loading…</Empty>
      ) : open.length === 0 ? (
        <Empty>No open positions yet.</Empty>
      ) : (
        open.map((p) => (
          <Link key={`${p.marketId}:${p.outcome}`} href={{ pathname: '/market/[slug]', params: { slug: p.slug } }} asChild>
            <Pressable accessibilityRole="link" style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
              <T style={styles.q} numberOfLines={2}>{p.question}</T>
              <View style={styles.rowBetween}>
                <T num style={{ fontFamily: F.semibold, color: p.outcome === 'yes' ? C.yesInk : C.no }}>
                  {formatCount(p.quantity)} {p.outcome === 'yes' ? 'Yes' : 'No'}
                  <T num style={styles.small}> · avg {k(p.avgPriceKobo)}</T>
                </T>
                <Pnl kobo={p.unrealizedPnlKobo} />
              </View>
              {p.marketStatus !== 'open' && <T style={styles.small}>{STATUS_TEXT[p.marketStatus]}</T>}
            </Pressable>
          </Link>
        ))
      )}

      <SectionTitle>Open orders</SectionTitle>
      {orders.loading ? (
        <Empty>Loading…</Empty>
      ) : (orders.data ?? []).length === 0 ? (
        <Empty>No resting orders.</Empty>
      ) : (
        <Card style={{ paddingVertical: 4 }}>
          {orders.data!.map((o, i) => (
            <OrderRow key={o.id} order={o} token={t} market={byId.get(o.marketId)} onCancelled={bump} first={i === 0} />
          ))}
        </Card>
      )}

      {(positions.data?.settled ?? []).length > 0 && (
        <>
          <SectionTitle>Settled markets</SectionTitle>
          <Card style={{ gap: 12 }}>
            {positions.data!.settled.map((s) => (
              <View key={s.marketId} style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <T numberOfLines={2}>{s.question}</T>
                  <T style={styles.small}>{STATUS_TEXT[s.status]}</T>
                </View>
                <Pnl kobo={s.realizedPnlKobo} />
              </View>
            ))}
          </Card>
        </>
      )}

      <SectionTitle>Recent trades</SectionTitle>
      {fills.loading ? (
        <Empty>Loading…</Empty>
      ) : (fills.data ?? []).length === 0 ? (
        <Empty>Your fills will appear here once an order matches.</Empty>
      ) : (
        <Card style={{ gap: 12 }}>
          {fills.data!.map((f) => (
            <View key={f.id} style={{ gap: 2 }}>
              <T numberOfLines={1} style={styles.small}>{byId.get(f.marketId)?.question ?? '—'}</T>
              <View style={styles.rowBetween}>
                <T num>
                  {f.action === 'buy' ? 'Bought' : 'Sold'} {formatCount(f.quantity)} {f.outcome === 'yes' ? 'Yes' : 'No'} @ {k(f.priceKobo)}
                </T>
                <T num style={styles.small}>{formatDateTime(f.createdAt)}</T>
              </View>
            </View>
          ))}
        </Card>
      )}
    </TabScreen>
  );
}

function HeroStat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  const { C } = useTheme();
  const styles = useStyles();
  const color = tone && tone > 0 ? C.nightPositive : tone && tone < 0 ? C.nightBrand : '#fff';
  return (
    <View style={{ flex: 1 }}>
      <T style={styles.heroLabel}>{label}</T>
      <T num style={{ color, fontFamily: F.semibold, fontSize: 15 }}>{value}</T>
    </View>
  );
}

function OrderRow({ order, token, market, onCancelled, first }: { order: ApiOrder; token: string; market?: ApiMarket; onCancelled: () => void; first: boolean }) {
  const { C } = useTheme();
  const styles = useStyles();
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
    <View style={[styles.orderRow, !first && { borderTopWidth: 1, borderTopColor: C.lineSoft }]}>
      <View style={{ flex: 1, gap: 2 }}>
        {market && <T numberOfLines={1} style={styles.small}>{market.question}</T>}
        <T num>
          {order.action === 'buy' ? 'Buy' : 'Sell'} {order.outcome === 'yes' ? 'Yes' : 'No'} · {formatCount(order.filledQuantity)}/{formatCount(order.quantity)} @ ₦
          {order.limitPriceKobo / 100}
        </T>
        {error && <T style={{ color: C.brandDeep, fontSize: 12 }}>{error}</T>}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel order" onPress={cancel} disabled={busy} style={[styles.cancel, busy && { opacity: 0.4 }]}>
        <T style={{ fontFamily: F.semibold, fontSize: 13 }}>{busy ? '…' : 'Cancel'}</T>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((C) => ({
  hero: { backgroundColor: C.night, borderRadius: R.xl, padding: 18, gap: 12 },
  heroLabel: { color: C.nightMuted, fontSize: 12 },
  heroValue: { color: '#fff', fontFamily: F.display, fontSize: 30, marginTop: -8 },
  heroRow: { flexDirection: 'row', gap: 12 },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: R.lg, padding: 16, gap: 8 },
  q: { fontFamily: F.display, fontSize: 15, lineHeight: 20 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  small: { fontSize: 12, color: C.muted },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  cancel: { borderWidth: 1, borderColor: C.lineStrong, borderRadius: R.sm, paddingHorizontal: 12, paddingVertical: 8 },
}));
