import { View } from 'react-native';

import { TabScreen } from '@/components/screen';
import { Card, Empty, ErrorBox, SectionTitle, SignInPrompt, T } from '@/components/ui';
import { F, R } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import { formatNaira } from '@/lib/money';
import { useSession } from '@/lib/session';
import { usePoll } from '@/lib/use-poll';

const k = (v: number) => formatNaira(BigInt(v));

const KIND_LABEL: Record<string, string> = {
  demo_grant: 'Welcome credits',
  order_reserve: 'Reserved for order',
  order_release: 'Released from order',
  sale_proceeds: 'Sale proceeds',
  settlement: 'Settlement payout',
};

export default function WalletScreen() {
  const { status } = useSession();
  if (status !== 'signedIn') {
    return <TabScreen title="Wallet">{status === 'signedOut' && <SignInPrompt what="wallet" />}</TabScreen>;
  }
  return <Wallet />;
}

function Wallet() {
  const { C } = useTheme();
  const styles = useStyles();
  const { token, version } = useSession();
  const t = token!;
  const wallet = usePoll(`wallet:${t}`, () => api.wallet(t), { intervalMs: 15_000, refresh: version });
  const txns = usePoll(`txns:${t}`, () => api.walletTransactions(t, 100), { intervalMs: 30_000, refresh: version });
  const w = wallet.data;

  return (
    <TabScreen title="Wallet" onRefresh={() => (wallet.reload(), txns.reload())}>
      {wallet.error != null && <ErrorBox error={wallet.error} onRetry={wallet.reload} />}
      <View style={styles.hero}>
        <T style={styles.heroLabel}>Available to trade</T>
        <T num style={styles.heroValue}>{w ? k(w.availableKobo) : '…'}</T>
        <T num style={styles.heroLabel}>{w ? `${k(w.reservedKobo)} reserved in open orders · ${k(w.availableKobo + w.reservedKobo)} total` : ' '}</T>
      </View>
      <View style={styles.notice}>
        <T style={{ color: C.brandDeep, fontFamily: F.semibold }}>Deposits and withdrawals are switched off</T>
        <T style={{ color: C.brandDeep, fontSize: 13, lineHeight: 19 }}>
          {w?.note ?? 'Virtual credits only. Real-money deposits and withdrawals are disabled pending regulatory approval.'} Credits have no cash value.
        </T>
      </View>

      <SectionTitle>Transactions</SectionTitle>
      {txns.loading ? (
        <Empty>Loading…</Empty>
      ) : (txns.data ?? []).length === 0 ? (
        <Empty>No transactions yet.</Empty>
      ) : (
        <Card style={{ gap: 14 }}>
          {txns.data!.map((x) => (
            <View key={x.id} style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <T style={{ fontFamily: F.medium }}>{KIND_LABEL[x.kind] ?? x.kind.replace(/_/g, ' ')}</T>
                <T style={styles.small} numberOfLines={2}>{x.description}</T>
                <T num style={styles.small}>{formatDateTime(x.createdAt)}</T>
              </View>
              <T num style={{ fontFamily: F.semibold, color: x.amountKobo > 0 ? C.ok : C.ink }}>
                {x.amountKobo > 0 ? '+' : ''}
                {k(x.amountKobo)}
              </T>
            </View>
          ))}
        </Card>
      )}
    </TabScreen>
  );
}

const useStyles = makeStyles((C) => ({
  hero: { backgroundColor: C.night, borderRadius: R.xl, padding: 18, gap: 6 },
  heroLabel: { color: C.nightMuted, fontSize: 12 },
  heroValue: { color: '#fff', fontFamily: F.display, fontSize: 30 },
  notice: { backgroundColor: C.brandTint, borderRadius: R.md, padding: 16, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  small: { fontSize: 12, color: C.muted, lineHeight: 17 },
}));
