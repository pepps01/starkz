import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PriceChart } from '@/components/price-chart';
import { Button, ErrorBox, Icon, IconButton, ICONS, Pnl, T } from '@/components/ui';
import { F, R } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { isApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/dates';
import {
  bestNoAsk,
  bestYesAsk,
  categoryName,
  change24hPts,
  historyToPoints,
  impliedPct,
  isTradable,
  STATUS_TEXT,
  toMarket,
  type BookLevel,
} from '@/lib/markets';
import { formatCount, formatNaira, formatNairaCompact } from '@/lib/money';
import { useSession } from '@/lib/session';
import { usePoll } from '@/lib/use-poll';

export default function MarketScreen() {
  const { C } = useTheme();
  const styles = useStyles();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [showBook, setShowBook] = useState(false);
  const { token, version } = useSession();
  const live = usePoll(`market:${slug}`, () => api.market(slug), { intervalMs: 5_000, refresh: version });
  const hist = usePoll(`history:${slug}`, () => api.history(slug), { intervalMs: 60_000, refresh: version });
  const positions = usePoll(token ? `pos:${token}` : null, () => api.positions(token!), { intervalMs: 15_000, refresh: version });
  const market = useMemo(() => (live.data ? toMarket(live.data) : null), [live.data]);
  const points = useMemo(() => (market ? historyToPoints(hist.data ?? [], market) : []), [hist.data, market]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!market) {
    const notFound = isApiError(live.error, 'not_found');
    return (
      <SafeAreaView style={[styles.screen, { padding: 20, gap: 16 }]}>
        <IconButton icon={ICONS.back} label="Back" tone="canvas" onPress={back} />
        {live.loading ? (
          <ActivityIndicator color={C.brand} style={{ marginTop: 40 }} />
        ) : notFound ? (
          <T style={styles.title}>Market not found</T>
        ) : (
          <ErrorBox error={live.error} onRetry={live.reload} />
        )}
      </SafeAreaView>
    );
  }

  const pct = impliedPct(market);
  const yesAsk = bestYesAsk(market);
  const noAsk = bestNoAsk(market);
  const change = change24hPts(market);
  const up = change >= 0;
  const tradable = isTradable(market);
  const mine = (positions.data?.open ?? []).filter((p) => p.marketId === market.id);
  const openTrade = (outcome: 'yes' | 'no', side: 'buy' | 'sell' = 'buy') =>
    router.push({ pathname: '/trade', params: { slug: market.slug, outcome, side } });

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={styles.topBar}>
        <IconButton icon={ICONS.back} label="Back" tone="canvas" onPress={back} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => { live.reload(); hist.reload(); }} />}
      >
        <View style={{ gap: 6 }}>
          <T style={styles.kicker}>
            {categoryName(market.categoryId)} · {market.status === 'open' ? `Closes ${formatDate(market.closesAt)}` : STATUS_TEXT[market.status]}
          </T>
          <T accessibilityRole="header" style={styles.title}>{market.question}</T>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 20 }}>
          <View>
            <T num style={styles.bigPct}>{pct}%</T>
            <T style={styles.small}>chance of Yes</T>
          </View>
          <T num style={[styles.change, { color: up ? C.yesInk : C.muted }]}>
            {up ? '+' : '−'}
            {Math.abs(change).toFixed(1)} pts in 24h
          </T>
        </View>
        {live.error != null && <T style={{ fontSize: 12, color: C.brandDeep }}>Live updates paused — showing the last prices received.</T>}

        {points.length >= 2 ? (
          <PriceChart history={points} />
        ) : (
          <View style={styles.noChart}>
            <T style={styles.small}>No trades yet — the chart starts with the first trade.</T>
          </View>
        )}
        <T style={styles.footnote}>Last traded Yes price each hour.</T>

        {mine.length > 0 && (
          <View style={styles.panel}>
            <T style={styles.panelTitle}>Your position</T>
            {mine.map((p) => (
              <View key={p.outcome} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <View>
                  <T num style={{ fontFamily: F.semibold }}>
                    {formatCount(p.quantity)} {p.outcome === 'yes' ? 'Yes' : 'No'}
                  </T>
                  <T num style={styles.small}>avg {formatNaira(BigInt(p.avgPriceKobo))}</T>
                </View>
                <Pnl kobo={p.unrealizedPnlKobo} />
                {tradable && (
                  <Pressable accessibilityRole="button" onPress={() => openTrade(p.outcome, 'sell')} style={styles.sellBtn}>
                    <T style={{ fontFamily: F.semibold, fontSize: 13 }}>Sell</T>
                  </Pressable>
                )}
              </View>
            ))}
          </View>
        )}

        <View style={styles.stats}>
          <Stat label="Volume" value={formatNairaCompact(market.volumeKobo)} />
          <Stat label="Traders" value={formatCount(market.traders)} />
          <Stat label="Spread" value={yesAsk !== null && market.yesBids[0] ? `₦${yesAsk - market.yesBids[0].priceNaira}` : '—'} />
        </View>

        <View style={styles.panel}>
          <T style={styles.panelTitle}>Resolution rules</T>
          <T style={styles.body}>
            <T style={{ fontFamily: F.semibold }}>Yes if </T>
            {market.yesRule}
          </T>
          <T style={styles.body}>
            <T style={{ fontFamily: F.semibold }}>No if </T>
            {market.noRule}
          </T>
          {market.sources.map((s) => (
            <Pressable key={s.url} accessibilityRole="link" onPress={() => Linking.openURL(s.url)} style={styles.source}>
              <T style={styles.sourceText}>Source: {s.label}</T>
              <Icon d={ICONS.external} size={14} color={C.yesInk} />
            </Pressable>
          ))}
          <T num style={styles.small}>
            Resolution by {formatDate(market.resolvesBy)} · ₦{formatCount(market.settlementNaira)} virtual credits per winning contract · {(market.feeBps / 100).toFixed(2)}% fee
          </T>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showBook }}
          onPress={() => setShowBook((v) => !v)}
          style={styles.rowLink}
        >
          <T style={{ fontFamily: F.semibold, fontSize: 15 }}>Order book</T>
          <View style={{ transform: [{ rotate: showBook ? '90deg' : '0deg' }] }}>
            <Icon d={ICONS.chevronRight} size={16} />
          </View>
        </Pressable>
        {showBook && (
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <Ladder title="Buy Yes at" levels={market.yesBids} tone="yes" />
            <Ladder title="Buy No at" levels={market.noBids} tone="no" />
          </View>
        )}
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={styles.bottomBar}>
        {tradable ? (
          <>
            <Button variant="yes" style={{ flex: 1 }} onPress={() => openTrade('yes')}>
              Buy Yes · ₦{yesAsk ?? '—'}
            </Button>
            <Button variant="no" style={{ flex: 1 }} onPress={() => openTrade('no')}>
              Buy No · ₦{noAsk ?? '—'}
            </Button>
          </>
        ) : (
          <Button variant="outline" style={{ flex: 1 }} disabled>
            {market.status === 'open' ? 'Trading closed' : STATUS_TEXT[market.status]}
          </Button>
        )}
      </SafeAreaView>
    </SafeAreaView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <T style={{ fontSize: 11, color: C.muted }}>{label}</T>
      <T num style={{ fontFamily: F.semibold, marginTop: 2 }}>{value}</T>
    </View>
  );
}

function Ladder({ title, levels, tone }: { title: string; levels: BookLevel[]; tone: 'yes' | 'no' }) {
  const { C } = useTheme();
  const styles = useStyles();
  const max = Math.max(1, ...levels.map((l) => l.contracts));
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <T style={[styles.small, { marginBottom: 4 }]}>{title}</T>
      {levels.length === 0 && <T style={styles.small}>No resting bids</T>}
      {levels.map((l) => (
        <View key={l.priceNaira} style={styles.level}>
          <View style={[StyleSheet.absoluteFill, { width: `${(l.contracts / max) * 100}%`, backgroundColor: tone === 'yes' ? C.yesTint : C.noTint, borderRadius: 6 }]} />
          <T num style={{ fontFamily: F.semibold, color: tone === 'yes' ? C.yesInk : C.no }}>₦{l.priceNaira}</T>
          <T num>{formatCount(l.contracts)}</T>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((C) => ({
  screen: { flex: 1, backgroundColor: C.surface },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  content: { paddingHorizontal: 20, paddingBottom: 24, gap: 16 },
  kicker: { fontSize: 12, fontFamily: F.semibold, color: C.brand },
  title: { fontFamily: F.display, fontSize: 23, lineHeight: 28 },
  bigPct: { fontFamily: F.display, fontSize: 38, color: C.yes, lineHeight: 42 },
  change: { fontSize: 13, fontFamily: F.semibold, paddingBottom: 18 },
  small: { fontSize: 12, color: C.muted },
  footnote: { fontSize: 11, color: C.muted, marginTop: -8 },
  noChart: { height: 130, borderRadius: R.md, backgroundColor: C.canvas, alignItems: 'center', justifyContent: 'center' },
  sellBtn: { borderWidth: 1, borderColor: C.lineStrong, borderRadius: R.sm, paddingHorizontal: 14, paddingVertical: 8 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: C.canvas, borderRadius: R.md, padding: 10 },
  panel: { borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 14, gap: 10 },
  panelTitle: { fontFamily: F.display, fontSize: 16 },
  body: { lineHeight: 20, color: C.inkSoft },
  source: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderWidth: 1, borderColor: C.line, borderRadius: R.sm, paddingHorizontal: 10, paddingVertical: 8 },
  sourceText: { color: C.yesInk, fontFamily: F.medium, fontSize: 13 },
  rowLink: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  level: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 7, borderRadius: 6, overflow: 'hidden' },
  bottomBar: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12, borderTopWidth: 1, borderTopColor: C.lineSoft, backgroundColor: C.surface },
}));
