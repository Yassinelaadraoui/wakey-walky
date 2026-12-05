import { DarkTheme, router, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { ActivityIndicator, AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getDeps } from '../presentation/deps';
import { useAppStore } from '../presentation/stores/appStore';
import { colors } from '../presentation/theme';

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.bg, card: colors.bg, text: colors.text, primary: colors.primary, border: colors.border },
};

export default function RootLayout() {
  const ready = useAppStore((s) => s.ready);
  const init = useAppStore((s) => s.init);

  useEffect(() => {
    init();
  }, [init]);

  // If the app is opened (or relaunched by native) while an alarm is ringing,
  // jump straight to the ring screen. Native also launches it full-screen.
  useEffect(() => {
    if (!ready) return;
    const { native } = getDeps();
    const goToRingIfActive = async () => {
      const s = await native.getActiveSession();
      if (s && (s.status === 'ringing' || s.status === 'interrupted')) router.navigate('/ring');
      useAppStore.getState().refreshLogs();
      useAppStore.getState().refreshPermissions();
    };
    goToRingIfActive();
    const sub = native.addSessionListener((s) => {
      if (s.status === 'ringing' && !s.preview) router.navigate('/ring');
    });
    const appSub = AppState.addEventListener('change', (st) => st === 'active' && goToRingIfActive());
    return () => {
      sub.remove();
      appSub.remove();
    };
  }, [ready]);

  return (
    <SafeAreaProvider>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        {!ready ? (
          <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.bg },
              headerTintColor: colors.text,
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.bg },
            }}
          >
            <Stack.Screen name="index" options={{ title: 'Walk-Up', headerLargeTitle: true }} />
            <Stack.Screen name="alarm/[id]" options={{ title: 'Alarm', presentation: 'modal' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="stats" options={{ title: 'Wake-up stats' }} />
            <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="ring" options={{ headerShown: false, gestureEnabled: false, animation: 'fade', presentation: 'fullScreenModal' }} />
            <Stack.Screen name="victory" options={{ headerShown: false, gestureEnabled: false, animation: 'fade' }} />
          </Stack>
        )}
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
