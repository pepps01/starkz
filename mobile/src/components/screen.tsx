import type { ReactNode } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { F } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import { T } from './ui';

/** A tab screen: large title, pull to refresh, scrolling content. */
export function TabScreen({ title, children, onRefresh }: { title: string; children: ReactNode; onRefresh?: () => void }) {
  const { C } = useTheme();
  const styles = useStyles();
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.canvas }}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={false} onRefresh={onRefresh} /> : undefined}
      >
        <T accessibilityRole="header" style={styles.h1}>{title}</T>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((C) => ({
  content: { padding: 20, paddingTop: 8, gap: 14 },
  h1: { fontFamily: F.display, fontSize: 28, marginTop: 8, marginBottom: 2 },
}));
