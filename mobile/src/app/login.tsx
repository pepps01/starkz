import { router } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthForm } from '@/components/auth-form';
import { IconButton, ICONS } from '@/components/ui';
import { useTheme } from '@/lib/theme';

export default function LoginScreen() {
  const { C } = useTheme();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.surface }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 8, alignItems: 'flex-end' }}>
          <IconButton icon={ICONS.close} label="Close" tone="canvas" onPress={close} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 4 }} keyboardShouldPersistTaps="handled">
          <AuthForm onDone={close} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
