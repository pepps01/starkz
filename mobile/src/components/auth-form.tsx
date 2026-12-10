import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { F } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { errorMessage, isApiError } from '@/lib/api-client';
import { useSession } from '@/lib/session';
import { Button, Field, T } from './ui';

type Mode = 'login' | 'register';

/** Log in or create an account. Calls onDone after the session is saved. */
export function AuthForm({ onDone, initialMode = 'login' }: { onDone?: () => void; initialMode?: Mode }) {
  const { C } = useTheme();
  const styles = useStyles();
  const { signIn } = useSession();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const session =
        mode === 'register'
          ? await api.register({ email: email.trim(), password, displayName: name.trim() })
          : await api.login({ email: email.trim(), password, totpCode: needTotp ? totp.trim() : '' });
      await signIn(session);
      onDone?.();
    } catch (e) {
      if (isApiError(e, 'totp_required')) setNeedTotp(true);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setNeedTotp(false);
  };

  const canSubmit = email.includes('@') && password.length > 0 && (mode === 'login' || (name.trim() && password.length >= 10)) && (!needTotp || totp.length === 6);

  return (
    <View style={{ gap: 16 }}>
      <View accessibilityRole="tablist" style={styles.segment}>
        {(['login', 'register'] as const).map((m) => (
          <Pressable
            key={m}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m }}
            onPress={() => switchMode(m)}
            style={[styles.segmentItem, mode === m && styles.segmentActive]}
          >
            <T style={[{ color: C.muted }, mode === m && { color: C.ink, fontFamily: F.semibold }]}>{m === 'login' ? 'Log in' : 'Create account'}</T>
          </Pressable>
        ))}
      </View>

      <View style={{ gap: 4 }}>
        <T accessibilityRole="header" style={styles.title}>
          {mode === 'login' ? 'Welcome back' : 'Start with ₦250,000 of virtual credits'}
        </T>
        <T style={styles.sub}>
          {mode === 'login'
            ? 'Log in to trade, track positions and manage your wallet.'
            : 'Practise trading on real-world events. Credits have no cash value and can’t be withdrawn.'}
        </T>
      </View>

      {mode === 'register' && <Field label="Display name" value={name} onChangeText={setName} autoComplete="nickname" maxLength={60} />}
      <Field label="Email" value={email} onChangeText={setEmail} autoComplete="email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
      <Field
        label={mode === 'register' ? 'Password (at least 10 characters)' : 'Password'}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
        maxLength={128}
      />
      {needTotp && mode === 'login' && (
        <Field
          label="6-digit code from your authenticator app"
          value={totp}
          onChangeText={(t) => setTotp(t.replace(/\D/g, ''))}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
        />
      )}
      {error && (
        <View accessibilityRole="alert" style={styles.error}>
          <T style={{ color: C.brandDeep }}>{error}</T>
        </View>
      )}
      <Button variant="brand" disabled={busy || !canSubmit} onPress={submit}>
        {busy ? 'Please wait…' : mode === 'login' ? (needTotp ? 'Verify and log in' : 'Log in') : 'Create account'}
      </Button>
      <T style={styles.small}>
        Starz is in demo mode. All balances are virtual; no real money is deposited, traded or withdrawn.
      </T>
    </View>
  );
}

const useStyles = makeStyles((C) => ({
  segment: { flexDirection: 'row', backgroundColor: C.canvas, borderRadius: 10, padding: 3 },
  segmentItem: { flex: 1, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: C.surface },
  title: { fontFamily: F.display, fontSize: 22, lineHeight: 27 },
  sub: { color: C.muted, lineHeight: 20 },
  error: { backgroundColor: C.brandTint, borderRadius: 12, padding: 14 },
  small: { fontSize: 12, color: C.muted, lineHeight: 17 },
}));
