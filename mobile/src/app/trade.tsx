import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';

import { Button, ErrorBox, T } from '@/components/ui';
import { F, R, tabular } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { errorMessage, newClientOrderId } from '@/lib/api-client';
import type { ApiPlaceOrderResult } from '@/lib/api-types';
import { bestNoAsk, bestYesAsk, isTradable, toMarket, type Market } from '@/lib/markets';
import { formatCount, formatNaira } from '@/lib/money';
import { complementPrice, quoteMarketOrder, quoteOrder, type Outcome, type Side, type TakeLevel } from '@/lib/pricing';
import { useSession } from '@/lib/session';
import { usePoll } from '@/lib/use-poll';

type OrderType = 'limit' | 'market';

type Submit = { state: 'idle' | 'review' | 'sending' } | { state: 'done'; result: ApiPlaceOrderResult } | { state: 'error'; message: string };

function takeLevels(m: Market, side: Side, outcome: Outcome): TakeLevel[] {
  if (side === 'buy') {
    const opposite = outcome === 'yes' ? m.noBids : m.yesBids;
    return opposite.map((l) => ({ priceNaira: complementPrice(l.priceNaira, m.settlementNaira), contracts: l.contracts }));
  }
  return outcome === 'yes' ? m.yesBids : m.noBids;
}

function touchPrice(m: Market, side: Side, outcome: Outcome): number | null {
  if (side === 'buy') return outcome === 'yes' ? bestYesAsk(m) : bestNoAsk(m);
  return (outcome === 'yes' ? m.yesBids : m.noBids)[0]?.priceNaira ?? null;
}

export default function TradeSheet() {
  const { C } = useTheme();
  const styles = useStyles();
  const params = useLocalSearchParams<{ slug: string; outcome?: string; side?: string }>();
  const { status, token, version, bump } = useSession();
  const live = usePoll(`market:${params.slug}`, () => api.market(params.slug), { intervalMs: 5_000, refresh: version });
  const market = useMemo(() => (live.data ? toMarket(live.data) : null), [live.data]);
  const [side, setSide] = useState<Side>(params.side === 'sell' ? 'sell' : 'buy');
  const [outcome, setOutcome] = useState<Outcome>(params.outcome === 'no' ? 'no' : 'yes');
  const [type, setType] = useState<OrderType>('limit');
  const [qtyText, setQtyText] = useState('10');
  const [priceText, setPriceText] = useState<string | null>(null); // null until the market loads
  const [submit, setSubmit] = useState<Submit>({ state: 'idle' });
  const clientOrderId = useRef('');

  const qty = Number(qtyText);
  // Seed the limit price at the touch once the market has loaded.
  const effectivePrice = priceText ?? (market ? String(touchPrice(market, side, outcome) ?? Math.round(market.settlementNaira / 2)) : '');
  const price = Number(effectivePrice);

  const result = useMemo(() => {
    if (!market) return null;
    const opts = { feeBps: market.feeBps, settlementNaira: market.settlementNaira };
    if (type === 'market') {
      const r = quoteMarketOrder({ side, levels: takeLevels(market, side, outcome), contracts: qty, ...opts });
      return r.ok
        ? { ok: true as const, quote: r.quote, note: r.unfilled > 0 ? `${formatCount(r.unfilled)} contracts exceed visible liquidity and would be cancelled.` : null }
        : r;
    }
    const r = quoteOrder({ side, priceNaira: price, contracts: qty, ...opts });
    return r.ok ? { ...r, note: null } : r;
  }, [market, type, side, outcome, qty, price]);

  if (!market || !result) {
    return (
      <View style={[styles.sheet, { justifyContent: 'center' }]}>
        {live.error != null && !live.loading ? <ErrorBox error={live.error} onRetry={live.reload} /> : <ActivityIndicator color={C.brand} />}
      </View>
    );
  }

  const setReviewing = (on: boolean) => setSubmit({ state: on ? 'review' : 'idle' });
  const reviewing = submit.state !== 'idle';

  function select(nextSide: Side, nextOutcome: Outcome) {
    setSide(nextSide);
    setOutcome(nextOutcome);
    setReviewing(false);
    const p = touchPrice(market!, nextSide, nextOutcome);
    if (p) setPriceText(String(p));
  }

  function review() {
    clientOrderId.current = newClientOrderId(); // one key per review, so a double tap can't place twice
    setReviewing(true);
  }

  async function place() {
    if (!token || !result?.ok) return;
    setSubmit({ state: 'sending' });
    try {
      const res = await api.placeOrder(token, market!.slug, {
        clientOrderId: clientOrderId.current,
        action: side,
        outcome,
        type,
        priceKobo: type === 'limit' ? price * 100 : 0,
        quantity: qty,
      });
      setSubmit({ state: 'done', result: res });
      bump();
    } catch (e) {
      setSubmit({ state: 'error', message: errorMessage(e) });
    }
  }

  const step = (d: number) => setQtyText(String(Math.max(1, (Number.isInteger(qty) ? qty : 0) + d)));
  const outcomeLabel = outcome === 'yes' ? 'Yes' : 'No';

  return (
    <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
      <T numberOfLines={2} style={styles.question}>{market.question}</T>

      <View style={styles.rowBetween}>
        <Segmented options={[['buy', 'Buy'], ['sell', 'Sell']]} value={side} onChange={(s) => select(s as Side, outcome)} label="Order side" />
        <Segmented options={[['limit', 'Limit'], ['market', 'Market']]} value={type} onChange={(t) => { setType(t as OrderType); setReviewing(false); }} label="Order type" />
      </View>

      <View style={{ flexDirection: 'row', gap: 10 }} accessibilityRole="radiogroup">
        <OutcomeButton label={`Yes ₦${bestYesAsk(market) ?? '—'}`} active={outcome === 'yes'} tone="yes" onPress={() => select(side, 'yes')} />
        <OutcomeButton label={`No ₦${bestNoAsk(market) ?? '—'}`} active={outcome === 'no'} tone="no" onPress={() => select(side, 'no')} />
      </View>

      <View style={{ gap: 6 }}>
        <T style={styles.label}>Contracts</T>
        <View style={styles.stepper}>
          <Pressable accessibilityRole="button" accessibilityLabel="Decrease contracts" onPress={() => step(-10)} style={styles.stepBtn}>
            <T style={styles.stepText}>−</T>
          </Pressable>
          <TextInput
            accessibilityLabel="Contracts"
            keyboardType="number-pad"
            value={qtyText}
            onChangeText={(t) => { setQtyText(t.replace(/[^0-9]/g, '')); setReviewing(false); }}
            style={[styles.qtyInput, tabular]}
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Increase contracts" onPress={() => step(10)} style={styles.stepBtn}>
            <T style={styles.stepText}>+</T>
          </Pressable>
        </View>
      </View>

      {type === 'limit' && (
        <View style={{ gap: 6 }}>
          <T style={styles.label}>Limit price per contract (₦1–₦{market.settlementNaira - 1})</T>
          <View style={styles.priceBox}>
            <T style={{ color: C.muted }}>₦</T>
            <TextInput
              accessibilityLabel="Limit price in naira"
              keyboardType="number-pad"
              value={effectivePrice}
              onChangeText={(t) => { setPriceText(t.replace(/[^0-9]/g, '')); setReviewing(false); }}
              style={[styles.priceInput, tabular]}
            />
            {Number.isInteger(price) && price > 0 && <T style={styles.small}>{Math.round((price / market.settlementNaira) * 100)}% implied</T>}
          </View>
        </View>
      )}

      {result.ok ? (
        <View style={styles.summary}>
          <Row label={side === 'buy' ? 'Cost' : 'Proceeds'} value={formatNaira(result.quote.notional)} />
          <Row label={`Trading fee (${(market.feeBps / 100).toFixed(2)}%)`} value={formatNaira(result.quote.fee)} />
          <Row label={side === 'buy' ? 'You pay' : 'You receive'} value={formatNaira(result.quote.total)} strong />
          {side === 'buy' && (
            <>
              <View style={{ height: 1, backgroundColor: C.line }} />
              <Row label={`If ${outcomeLabel} wins you get`} value={formatNaira(result.quote.payoutIfWin)} strong accent />
              <Row label="Max profit" value={formatNaira(result.quote.maxProfit)} accent />
            </>
          )}
          {result.note && <T style={{ color: C.brandDeep, fontSize: 12 }}>{result.note}</T>}
        </View>
      ) : (
        <View accessibilityRole="alert" style={styles.error}>
          <T style={{ color: C.brandDeep }}>{result.error}</T>
        </View>
      )}

      {!isTradable(market) ? (
        <Button variant="outline" disabled>Trading is closed for this market</Button>
      ) : status !== 'signedIn' ? (
        <Button variant="brand" onPress={() => router.push('/login')}>
          Log in to trade
        </Button>
      ) : submit.state === 'done' ? (
        <View style={styles.done} accessibilityLiveRegion="polite">
          <OrderOutcome result={submit.result} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button variant="outline" style={{ flex: 1 }} onPress={() => setReviewing(false)}>New order</Button>
            <Button variant="brand" style={{ flex: 1 }} onPress={() => router.back()}>Done</Button>
          </View>
        </View>
      ) : reviewing && result.ok ? (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <T num style={{ fontFamily: F.semibold, lineHeight: 21 }}>
            {side === 'buy' ? 'Buy' : 'Sell'} {formatCount(qty)} {outcomeLabel} {type === 'limit' ? `at ₦${price} limit` : 'at market'} ·{' '}
            {side === 'buy' ? 'pay about' : 'receive about'} {formatNaira(result.quote.total)}
          </T>
          {submit.state === 'error' && <T style={{ color: C.brandDeep, fontSize: 13, lineHeight: 19 }}>{submit.message}</T>}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button variant="outline" style={{ flex: 1 }} onPress={() => setReviewing(false)} disabled={submit.state === 'sending'}>
              Edit
            </Button>
            <Button variant="brand" style={{ flex: 1 }} onPress={place} disabled={submit.state === 'sending'}>
              {submit.state === 'sending' ? 'Placing…' : 'Place order'}
            </Button>
          </View>
        </View>
      ) : (
        <Button variant="brand" disabled={!result.ok} onPress={review}>
          Review order
        </Button>
      )}
      <T style={styles.small}>
        Prices are a preview. The exchange recalculates every order, reserves funds until it fills or is cancelled, and matches by price, then time.
      </T>
    </ScrollView>
  );
}

function OrderOutcome({ result }: { result: ApiPlaceOrderResult }) {
  const styles = useStyles();
  const { order, fills } = result;
  const filled = fills.reduce((n, f) => n + f.quantity, 0);
  const notional = fills.reduce((n, f) => n + f.priceKobo * f.quantity, 0);
  const remaining = order.quantity - order.filledQuantity;
  const label = order.outcome === 'yes' ? 'Yes' : 'No';
  return (
    <View style={{ gap: 6 }}>
      <T style={{ fontFamily: F.display, fontSize: 18 }}>Order placed</T>
      <T num style={{ lineHeight: 20 }}>
        {filled > 0
          ? `${order.action === 'buy' ? 'Bought' : 'Sold'} ${formatCount(filled)} ${label} at an average of ${formatNaira(BigInt(Math.round(notional / filled)))}.`
          : 'No contracts matched straight away.'}
      </T>
      {(order.status === 'open' || order.status === 'partially_filled') && (
        <T num style={styles.small}>
          {formatCount(remaining)} contracts are resting on the book at ₦{order.limitPriceKobo / 100}. Funds stay reserved until the order fills or you cancel it in Portfolio.
        </T>
      )}
      {order.status === 'cancelled' && remaining > 0 && (
        <T num style={styles.small}>{formatCount(remaining)} contracts could not fill and were cancelled.</T>
      )}
    </View>
  );
}

function Segmented({ options, value, onChange, label }: { options: [string, string][]; value: string; onChange: (v: string) => void; label: string }) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segment}>
      {options.map(([v, text]) => (
        <Pressable
          key={v}
          accessibilityRole="radio"
          accessibilityState={{ selected: value === v }}
          onPress={() => onChange(v)}
          style={[styles.segmentItem, value === v && styles.segmentActive]}
        >
          <T style={[{ color: C.muted }, value === v && { color: C.ink, fontFamily: F.semibold }]}>{text}</T>
        </Pressable>
      ))}
    </View>
  );
}

function OutcomeButton({ label, active, tone, onPress }: { label: string; active: boolean; tone: 'yes' | 'no'; onPress: () => void }) {
  const { C } = useTheme();
  const styles = useStyles();
  const fill = tone === 'yes' ? C.yes : C.no;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.outcome, active ? { backgroundColor: fill } : { backgroundColor: C.canvas, borderWidth: 1, borderColor: C.lineStrong }]}
    >
      <T num style={{ fontFamily: F.semibold, fontSize: 15, color: active ? '#fff' : tone === 'yes' ? C.yesInk : C.inkSoft }}>{label}</T>
    </Pressable>
  );
}

function Row({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.rowBetween}>
      <T style={{ color: C.muted }}>{label}</T>
      <T num style={[strong && { fontFamily: F.bold }, accent && { color: C.yesInk }]}>{value}</T>
    </View>
  );
}

const useStyles = makeStyles((C) => ({
  sheet: { padding: 20, paddingTop: 24, gap: 16, backgroundColor: C.surface, flexGrow: 1 },
  question: { fontFamily: F.display, fontSize: 17, lineHeight: 22 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  segment: { flexDirection: 'row', backgroundColor: C.canvas, borderRadius: 10, padding: 3 },
  segmentItem: { paddingHorizontal: 14, height: 38, borderRadius: 8, justifyContent: 'center' },
  segmentActive: { backgroundColor: C.surface },
  outcome: { flex: 1, height: 52, borderRadius: R.md, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 13, color: C.muted },
  stepper: { flexDirection: 'row', alignItems: 'center', height: 52, borderWidth: 1, borderColor: C.lineStrong, borderRadius: R.md },
  stepBtn: { width: 52, height: 50, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 22, color: C.muted },
  qtyInput: { flex: 1, textAlign: 'center', fontFamily: F.semibold, fontSize: 20, color: C.ink },
  priceBox: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 48, borderWidth: 1, borderColor: C.lineStrong, borderRadius: R.md, paddingHorizontal: 14 },
  priceInput: { flex: 1, fontFamily: F.regular, fontSize: 16, color: C.ink },
  small: { fontSize: 12, color: C.muted, lineHeight: 17 },
  summary: { backgroundColor: C.canvas, borderRadius: R.md, padding: 16, gap: 10 },
  error: { backgroundColor: C.brandTint, borderRadius: R.md, padding: 16 },
  notice: { backgroundColor: C.canvas, borderRadius: R.md, padding: 16, gap: 12 },
  done: { backgroundColor: C.okTint, borderRadius: R.md, padding: 16, gap: 12 },
}));
