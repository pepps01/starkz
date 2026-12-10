import { router } from 'expo-router';
import type { ReactNode } from 'react';
import {
  Pressable,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { F, R, tabular } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { errorMessage, isApiError } from '@/lib/api-client';
import { formatNaira } from '@/lib/money';

export function T({ style, num, ...props }: TextProps & { num?: boolean }) {
  const styles = useStyles();
  return <Text {...props} style={[styles.text, num && tabular, style]} />;
}

export function Icon({ d, size = 18, color, strokeWidth = 2 }: { d: string; size?: number; color?: string; strokeWidth?: number }) {
  const { C } = useTheme();
  color ??= C.ink;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <Path d={d} />
    </Svg>
  );
}

export const ICONS = {
  back: 'M15 18l-6-6 6-6',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-3.5-3.5',
  bell: 'M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4',
  star: 'M12 3l2.6 6 6.4.6-4.8 4.3 1.4 6.3L12 17l-5.6 3.2 1.4-6.3L3 9.6 9.4 9z',
  share: 'M12 3v13M7 8l5-5 5 5M5 14v6h14v-6',
  chevronRight: 'M9 18l6-6-6-6',
  close: 'M6 6l12 12M18 6L6 18',
  markets: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  portfolio: 'M21 12a9 9 0 11-9-9v9zM14 3a7 7 0 017 7h-7z',
  wallet: 'M3 6h18v14H3zM16 13h2M3 10h18',
  account: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c1-4 4-6 8-6s7 2 8 6',
  external: 'M14 3h7v7M10 14L21 3M21 14v7H3V3h7',
} as const;

export function StarzMark({ size = 26 }: { size?: number }) {
  const { C } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: 7, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size * 0.55} height={size * 0.55} viewBox="0 0 24 24">
        <Path d="M12 0L14.6 9.4 24 12 14.6 14.6 12 24 9.4 14.6 0 12 9.4 9.4Z" fill="#fff" />
      </Svg>
    </View>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  tone = 'light',
}: {
  icon: string;
  label: string;
  onPress?: () => void;
  tone?: 'light' | 'canvas';
}) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconButton,
        tone === 'light' ? { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line } : { backgroundColor: C.canvas },
        pressed && { opacity: 0.6 },
      ]}
    >
      <Icon d={icon} />
    </Pressable>
  );
}

export function Button({
  children,
  variant,
  style,
  ...props
}: PressableProps & { children: ReactNode; variant: 'brand' | 'yes' | 'no' | 'outline'; style?: StyleProp<ViewStyle> }) {
  const { C } = useTheme();
  const styles = useStyles();
  const bg = { brand: C.brand, yes: C.yes, no: C.no, outline: C.surface }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      {...props}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg },
        variant === 'outline' && { borderWidth: 1, borderColor: C.lineStrong },
        props.disabled && { opacity: 0.4 },
        pressed && !props.disabled && { opacity: 0.85 },
        style,
      ]}
    >
      <T num style={[styles.buttonText, variant === 'outline' && { color: C.ink }]}>
        {children}
      </T>
    </Pressable>
  );
}

export function ProbabilityBar({ pct, height = 6 }: { pct: number; height?: number }) {
  const { C } = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={`${pct}% chance of Yes`}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={{ flex: 1, height, borderRadius: height / 2, backgroundColor: C.lineStrong, overflow: 'hidden' }}
    >
      <View style={{ width: `${pct}%`, height, backgroundColor: C.yes }} />
    </View>
  );
}

export function DemoBadge() {
  const styles = useStyles();
  return (
    <View style={styles.demo}>
      <T style={styles.demoText}>DEMO · VC</T>
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.sectionRow}>
      <T accessibilityRole="header" style={styles.sectionTitle}>{children}</T>
      {right}
    </View>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <T style={styles.empty}>{children}</T>;
}

/** Signed P&L in naira: green up, red down. */
export function Pnl({ kobo, style }: { kobo: number | null | undefined; style?: TextProps['style'] }) {
  const { C } = useTheme();
  if (kobo == null) return <T style={[{ color: C.muted }, style]}>—</T>;
  const color = kobo > 0 ? C.ok : kobo < 0 ? C.brandDeep : C.muted;
  return (
    <T num style={[{ color, fontFamily: F.medium }, style]}>
      {kobo > 0 ? '+' : ''}
      {formatNaira(BigInt(kobo))}
    </T>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <View style={{ gap: 6 }}>
      <T style={styles.fieldLabel}>{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor={C.muted} {...props} style={[styles.input, props.style]} />
    </View>
  );
}

/** Error panel; network errors explain how to reach a local exchange. */
export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { C } = useTheme();
  const styles = useStyles();
  const offline = isApiError(error, 'network_error');
  return (
    <View accessibilityRole="alert" style={styles.errorBox}>
      <T style={{ color: C.brandDeep, fontFamily: F.semibold }}>{offline ? 'Can’t reach the Starz exchange' : 'Something went wrong'}</T>
      <T style={{ color: C.brandDeep, fontSize: 13, lineHeight: 19 }}>
        {offline
          ? 'Check your connection. In development, run the API on port 8080 of the computer running Expo, or set EXPO_PUBLIC_STARZ_API_URL.'
          : errorMessage(error)}
      </T>
      {onRetry && (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <T style={{ color: '#fff', fontFamily: F.semibold, fontSize: 13 }}>Try again</T>
        </Pressable>
      )}
    </View>
  );
}

export function SignInPrompt({ what }: { what: string }) {
  const { C } = useTheme();
  return (
    <Card style={{ gap: 12 }}>
      <T style={{ fontFamily: F.display, fontSize: 20 }}>Log in to see your {what}</T>
      <T style={{ color: C.muted, lineHeight: 20 }}>New accounts start with ₦250,000 of virtual credits to practise with. They have no cash value.</T>
      <Button variant="brand" onPress={() => router.push('/login')}>
        Log in or create account
      </Button>
    </Card>
  );
}

const useStyles = makeStyles((C) => ({
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: R.lg, padding: 16 },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  sectionTitle: { fontFamily: F.display, fontSize: 18 },
  empty: { color: C.muted, textAlign: 'center', paddingVertical: 18, backgroundColor: C.canvas, borderRadius: R.md, overflow: 'hidden' },
  fieldLabel: { fontSize: 13, color: C.muted },
  input: { height: 50, borderRadius: R.md, borderWidth: 1, borderColor: C.lineStrong, backgroundColor: C.surface, paddingHorizontal: 14, fontFamily: F.regular, fontSize: 16, color: C.ink },
  errorBox: { backgroundColor: C.brandTint, borderRadius: R.md, padding: 16, gap: 6 },
  retry: { alignSelf: 'flex-start', backgroundColor: C.brand, borderRadius: R.sm, paddingHorizontal: 12, paddingVertical: 8, marginTop: 4 },
  text: { fontFamily: F.regular, color: C.ink, fontSize: 14 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  button: { height: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { color: '#fff', fontFamily: F.semibold, fontSize: 15 },
  demo: { backgroundColor: C.brandTint, borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 3 },
  demoText: { color: C.brandDeep, fontFamily: F.bold, fontSize: 11 },
}));
