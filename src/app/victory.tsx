import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VICTORY_LINES } from '../domain/ring/messages';
import { Button } from '../presentation/components/ui';
import { getDeps } from '../presentation/deps';
import { useAppStore } from '../presentation/stores/appStore';
import { colors, formatDuration, space, stageNames, type } from '../presentation/theme';
import { RingSnapshot } from '../platform/types';

export default function Victory() {
  const [s, setS] = useState<RingSnapshot | null>(null);
  const streak = useAppStore((st) => st.stats().currentStreak);
  const { native } = getDeps();

  useEffect(() => {
    native.getActiveSession().then(setS);
    // Import the wake log written by native so the streak includes today.
    useAppStore.getState().refreshLogs();
  }, [native]);

  const done = async () => {
    await native.acknowledgeEnd();
    router.replace('/');
  };

  const won = s?.status === 'victory';
  const headline = won ? VICTORY_LINES[(s?.firedAt ?? 0) % VICTORY_LINES.length] : 'Alarm stopped';
  const sub = !s
    ? ''
    : won
      ? s.dismissMethod === 'math'
        ? `Solved in ${formatDuration(s.elapsedMs)}.`
        : `${s.steps} steps in ${formatDuration(s.elapsedMs)}. You made it to ${stageNames[s.stageReached]}.`
      : s.stopReason === 'auto_stop'
        ? 'The safety time limit was reached. No streak today.'
        : 'Stopped with the emergency control. No streak today.';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space(6), justifyContent: 'center', gap: space(6) }}>
      <View style={{ alignItems: 'center', gap: space(3) }}>
        <Text style={{ fontSize: 96 }}>{won ? '🌅' : '🛑'}</Text>
        <Text style={[type.h1, { color: colors.text, fontSize: 40, textAlign: 'center' }]}>{headline}</Text>
        <Text style={[type.body, { color: colors.textDim, textAlign: 'center' }]}>{sub}</Text>
        {won && streak > 0 ? <Text style={[type.h2, { color: colors.primary }]}>🔥 {streak}-day streak</Text> : null}
      </View>
      <Button title="Start the day" onPress={done} />
    </SafeAreaView>
  );
}
