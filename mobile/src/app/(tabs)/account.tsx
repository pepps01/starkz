import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';

import { AuthForm } from '@/components/auth-form';
import { TabScreen } from '@/components/screen';
import { Button, Card, Empty, Field, SectionTitle, T } from '@/components/ui';
import { F, R } from '@/constants/theme';
import { makeStyles, useTheme, type ThemePreference } from '@/lib/theme';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/api-client';
import type { ApiTotpSetup } from '@/lib/api-types';
import { formatDate, formatDateTime } from '@/lib/dates';
import { useSession } from '@/lib/session';
import { usePoll } from '@/lib/use-poll';

export default function AccountScreen() {
  const { C } = useTheme();
  const styles = useStyles();
  const { status, user, signOut } = useSession();
  if (status !== 'signedIn' || !user) {
    return (
      <TabScreen title="Account">
        {status === 'signedOut' && (
          <Card>
            <AuthForm />
          </Card>
        )}
        <Appearance />
      </TabScreen>
    );
  }
  return (
    <TabScreen title="Account">
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={styles.avatar}>
            <T style={{ color: C.onInk, fontFamily: F.displayBold, fontSize: 18 }}>{user.displayName.trim().charAt(0).toUpperCase()}</T>
          </View>
          <View style={{ flex: 1 }}>
            <T style={{ fontFamily: F.semibold, fontSize: 16 }}>{user.displayName}</T>
            <T style={styles.small}>{user.email}{user.emailVerified ? '' : ' · not verified'}</T>
          </View>
        </View>
        <T style={styles.small}>Member since {formatDate(user.createdAt)} · {user.roles.map((r) => r.replace(/_/g, ' ')).join(', ')}</T>
      </Card>
      <Appearance />
      <TwoFactor />
      <Notifications />
      <Button variant="outline" onPress={signOut}>
        Log out
      </Button>
    </TabScreen>
  );
}

const APPEARANCE: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Light, dark, or follow the device setting. */
function Appearance() {
  const { C, preference, setPreference } = useTheme();
  const styles = useStyles();
  return (
    <>
      <SectionTitle>Appearance</SectionTitle>
      <View accessibilityRole="radiogroup" style={styles.segment}>
        {APPEARANCE.map((o) => {
          const active = preference === o.value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              onPress={() => setPreference(o.value)}
              style={[styles.segmentItem, active && { backgroundColor: C.surface }]}
            >
              <T style={[styles.segmentText, active && { color: C.ink, fontFamily: F.semibold }]}>{o.label}</T>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

function TwoFactor() {
  const { C } = useTheme();
  const styles = useStyles();
  const { user, token, refreshUser } = useSession();
  const [setup, setSetup] = useState<ApiTotpSetup | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const enabled = user?.twoFactorEnabled ?? false;

  async function run(fn: () => Promise<void>, success?: string) {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      if (success) setMessage({ ok: true, text: success });
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const confirm = () =>
    run(async () => {
      if (enabled) await api.totpDisable(token!, code);
      else await api.totpEnable(token!, code);
      setSetup(null);
      setCode('');
      await refreshUser();
    }, enabled ? 'Two-factor authentication is off.' : 'Two-factor authentication is on.');

  return (
    <>
      <SectionTitle>Two-factor authentication</SectionTitle>
      <Card style={{ gap: 12 }}>
        <T style={{ color: C.muted, lineHeight: 20 }}>
          {enabled
            ? 'On. You’ll be asked for a code from your authenticator app each time you log in.'
            : 'Off. Add a second step to logging in with an authenticator app.'}
        </T>
        {!enabled && !setup && (
          <Button variant="outline" disabled={busy} onPress={() => run(async () => setSetup(await api.totpSetup(token!)))}>
            Set up two-factor authentication
          </Button>
        )}
        {!enabled && setup && (
          <View style={styles.setup}>
            <T style={{ lineHeight: 20 }}>1. Add this key to your authenticator app:</T>
            <T num selectable style={styles.secret}>{setup.secret}</T>
            <Pressable accessibilityRole="link" onPress={() => Linking.openURL(setup.otpauthUri).catch(() => undefined)}>
              <T style={{ color: C.yesInk, fontFamily: F.semibold }}>Open in authenticator app</T>
            </Pressable>
            <T style={{ lineHeight: 20 }}>2. Enter the 6-digit code it shows.</T>
          </View>
        )}
        {(enabled || setup) && (
          <>
            <Field
              label={enabled ? 'Code from your app, to turn it off' : '6-digit code'}
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              maxLength={6}
            />
            <Button variant={enabled ? 'outline' : 'brand'} disabled={busy || code.length !== 6} onPress={confirm}>
              {enabled ? 'Turn off' : 'Turn on'}
            </Button>
          </>
        )}
        {message && (
          <T accessibilityRole={message.ok ? undefined : 'alert'} style={{ color: message.ok ? C.ok : C.brandDeep }}>
            {message.text}
          </T>
        )}
      </Card>
    </>
  );
}

function Notifications() {
  const { C } = useTheme();
  const styles = useStyles();
  const { token, version } = useSession();
  const t = token!;
  const list = usePoll(`notes:${t}`, () => api.notifications(t), { intervalMs: 30_000, refresh: version });
  const unread = (list.data ?? []).filter((n) => !n.readAt).length;
  return (
    <>
      <SectionTitle
        right={
          unread > 0 && (
            <Pressable accessibilityRole="button" onPress={() => api.markNotificationsRead(t).then(list.reload).catch(() => undefined)}>
              <T style={{ color: C.yesInk, fontFamily: F.semibold, fontSize: 13 }}>Mark all read</T>
            </Pressable>
          )
        }
      >
        Notifications{unread ? ` · ${unread} new` : ''}
      </SectionTitle>
      {list.loading ? (
        <Empty>Loading…</Empty>
      ) : (list.data ?? []).length === 0 ? (
        <Empty>Order fills, cancellations and market results will appear here.</Empty>
      ) : (
        <Card style={{ gap: 14 }}>
          {list.data!.map((n) => (
            <View key={n.id} style={{ flexDirection: 'row', gap: 10 }}>
              <View style={[styles.dot, { backgroundColor: n.readAt ? 'transparent' : C.brand }]} />
              <View style={{ flex: 1, gap: 2 }}>
                <T style={{ fontFamily: F.medium }}>{n.title}</T>
                <T style={styles.small}>{n.body}</T>
                <T num style={styles.small}>{formatDateTime(n.createdAt)}</T>
              </View>
            </View>
          ))}
        </Card>
      )}
    </>
  );
}

const useStyles = makeStyles((C) => ({
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 12, color: C.muted, lineHeight: 17 },
  setup: { backgroundColor: C.canvas, borderRadius: R.md, padding: 14, gap: 8 },
  secret: { fontSize: 16, letterSpacing: 1.5, backgroundColor: C.surface, borderRadius: R.sm, padding: 10, fontFamily: F.semibold },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  segment: { flexDirection: 'row', gap: 4, backgroundColor: C.sunken, padding: 3, borderRadius: R.md },
  segmentItem: { flex: 1, height: 40, borderRadius: R.sm + 1, alignItems: 'center', justifyContent: 'center' },
  segmentText: { color: C.muted, fontSize: 14 },
}));
