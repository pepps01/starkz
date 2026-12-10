import { Link, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorBox, IconButton, ICONS, ProbabilityBar, StarzMark, T } from '@/components/ui';
import { F, R } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { CATEGORIES, impliedPct, toMarket, type CategoryId, type Market } from '@/lib/markets';
import { formatNaira, formatNairaCompact } from '@/lib/money';
import { useSession } from '@/lib/session';
import { usePoll } from '@/lib/use-poll';

const SHORT: Record<CategoryId, string> = {
  politics: 'Politics',
  economics: 'Economics',
  sports: 'Sports',
  entertainment: 'Entertainment',
  technology: 'Tech',
  business: 'Business',
  crypto: 'Crypto',
  global: 'World',
};

const short = (id: string) => SHORT[id as CategoryId] ?? id;

export default function MarketsScreen() {
  const { C } = useTheme();
  const styles = useStyles();
  const [category, setCategory] = useState<CategoryId | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const { token, version } = useSession();
  const feed = usePoll('markets', () => api.markets(), { intervalMs: 15_000 });
  const markets = useMemo(() => (feed.data ?? []).map(toMarket), [feed.data]);
  const wallet = usePoll(token ? `wallet:${token}` : null, () => api.wallet(token!), { intervalMs: 15_000, refresh: version });
  const notes = usePoll(token ? `notes:${token}` : null, () => api.notifications(token!, 20), { intervalMs: 30_000, refresh: version });
  const unread = (notes.data ?? []).filter((n) => !n.readAt).length;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets
      .filter((m) => (!category || m.categoryId === category) && (!q || m.question.toLowerCase().includes(q)))
      .sort((a, b) => b.traders - a.traders || b.volumeContracts - a.volumeContracts);
  }, [markets, category, query]);

  const usedCategories = CATEGORIES.filter((c) => markets.some((m) => m.categoryId === c.id));

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.brandRow} accessibilityRole="header">
          <StarzMark />
          <T style={styles.brand}>Starz</T>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <IconButton icon={searching ? ICONS.close : ICONS.search} label={searching ? 'Close search' : 'Search markets'} onPress={() => { setSearching((s) => !s); setQuery(''); }} />
          <View>
            <IconButton icon={ICONS.bell} label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onPress={() => router.push('/account')} />
            {unread > 0 && <View style={styles.dot} />}
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => { feed.reload(); wallet.reload(); }} />}
      >
        {searching && (
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search markets"
            placeholderTextColor={C.muted}
            accessibilityLabel="Search markets"
            style={styles.search}
          />
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(token ? '/wallet' : '/login')}
          style={({ pressed }) => [styles.balanceCard, pressed && { opacity: 0.9 }]}
        >
          <View style={styles.rowBetween}>
            <T style={styles.balanceLabel}>{token ? 'Available to trade' : 'Virtual credits'}</T>
            <T style={styles.balanceDemo}>DEMO · NO CASH VALUE</T>
          </View>
          {token ? (
            <>
              <T num style={styles.balanceTitle}>{wallet.data ? formatNaira(BigInt(wallet.data.availableKobo)) : '…'}</T>
              <T num style={styles.balanceBody}>
                {wallet.data ? `${formatNaira(BigInt(wallet.data.reservedKobo))} reserved in open orders` : 'Loading balance…'}
              </T>
            </>
          ) : (
            <>
              <T style={styles.balanceTitle}>Practise with ₦250,000</T>
              <T style={styles.balanceBody}>Create a free account to get virtual credits and start trading. Tap to sign up.</T>
            </>
          )}
        </Pressable>

        {feed.error != null && feed.data === undefined && <ErrorBox error={feed.error} onRetry={feed.reload} />}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityRole="tablist">
          <Chip label="For you" active={!category} onPress={() => setCategory(null)} />
          {usedCategories.map((c) => (
            <Chip key={c.id} label={short(c.id)} active={category === c.id} onPress={() => setCategory(c.id)} />
          ))}
        </ScrollView>

        {visible.map((m) => (
          <MarketCard key={m.slug} market={m} />
        ))}
        {feed.loading && <T style={{ color: C.muted, textAlign: 'center', padding: 24 }}>Loading markets…</T>}
        {!feed.loading && feed.data && visible.length === 0 && (
          <T style={{ color: C.muted, textAlign: 'center', padding: 24 }}>{markets.length ? 'No markets match.' : 'No markets are listed yet.'}</T>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, active ? { backgroundColor: C.ink } : { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }]}
    >
      <T style={[styles.chipText, active && { color: C.onInk, fontFamily: F.semibold }]}>{label}</T>
    </Pressable>
  );
}

function MarketCard({ market }: { market: Market }) {
  const styles = useStyles();
  const pct = impliedPct(market);
  return (
    <Link href={{ pathname: '/market/[slug]', params: { slug: market.slug } }} asChild>
      <Pressable style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]} accessibilityRole="link">
        <View style={styles.rowBetween}>
          <T style={styles.cardCat}>{short(market.categoryId)}</T>
          <T num style={styles.cardVol}>{formatNairaCompact(market.volumeKobo)} vol</T>
        </View>
        <T style={styles.cardQ}>{market.question}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <ProbabilityBar pct={pct} />
          <T num style={styles.cardPct}>{pct}% Yes</T>
        </View>
      </Pressable>
    </Link>
  );
}

const useStyles = makeStyles((C) => ({
  screen: { flex: 1, backgroundColor: C.canvas },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brand: { fontFamily: F.displayBold, fontSize: 19 },
  content: { paddingHorizontal: 20, paddingBottom: 24, gap: 14 },
  search: { height: 46, borderRadius: R.md, borderWidth: 1, borderColor: C.lineStrong, backgroundColor: C.surface, paddingHorizontal: 14, fontFamily: F.regular, fontSize: 15, color: C.ink },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  balanceCard: { backgroundColor: C.night, borderRadius: R.xl, padding: 18, gap: 6 },
  balanceLabel: { color: C.nightMuted, fontSize: 12 },
  balanceDemo: { color: C.nightBrand, fontSize: 11, fontFamily: F.bold },
  balanceTitle: { color: '#fff', fontFamily: F.display, fontSize: 24 },
  balanceBody: { color: C.nightMuted, fontSize: 13, lineHeight: 19 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: R.pill },
  chipText: { fontSize: 13 },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: R.lg, padding: 16, gap: 10 },
  cardCat: { color: C.brand, fontFamily: F.semibold, fontSize: 12 },
  cardVol: { color: C.muted, fontSize: 12 },
  cardQ: { fontFamily: F.display, fontSize: 16, lineHeight: 21 },
  cardPct: { color: C.yesInk, fontFamily: F.semibold, fontSize: 13 },
  dot: { position: 'absolute', top: 8, right: 9, width: 9, height: 9, borderRadius: 5, backgroundColor: C.brand, borderWidth: 1.5, borderColor: C.surface },
}));

