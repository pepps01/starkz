import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from 'expo-router/ui';
import { Pressable, View, type PressableProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, ICONS, T } from '@/components/ui';
import { F } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';

function TabButton({ isFocused, icon, label, ...props }: TabTriggerSlotProps & { icon: string; label: string }) {
  const { C } = useTheme();
  const styles = useStyles();
  const color = isFocused ? C.brand : C.muted;
  return (
    <Pressable {...(props as PressableProps)} accessibilityRole="tab" accessibilityState={{ selected: isFocused }} style={styles.tab}>
      <Icon d={icon} size={22} color={color} />
      <T style={[styles.label, { color }, isFocused && { fontFamily: F.semibold }]}>{label}</T>
    </Pressable>
  );
}

export default function TabsLayout() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Tabs>
      <TabSlot />
      <TabList asChild>
        <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <TabTrigger name="index" href="/" asChild>
            <TabButton icon={ICONS.markets} label="Markets" />
          </TabTrigger>
          <TabTrigger name="portfolio" href="/portfolio" asChild>
            <TabButton icon={ICONS.portfolio} label="Portfolio" />
          </TabTrigger>
          <TabTrigger name="wallet" href="/wallet" asChild>
            <TabButton icon={ICONS.wallet} label="Wallet" />
          </TabTrigger>
          <TabTrigger name="account" href="/account" asChild>
            <TabButton icon={ICONS.account} label="Account" />
          </TabTrigger>
        </View>
      </TabList>
    </Tabs>
  );
}

const useStyles = makeStyles((C) => ({
  bar: { flexDirection: 'row', backgroundColor: C.surface, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48 },
  label: { fontSize: 11 },
}));
