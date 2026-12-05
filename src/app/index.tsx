import { Redirect, router, Stack } from 'expo-router';
import React from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { describeRepeat, formatCountdown, nextAlarm } from '../domain/alarm/schedule';
import { Alarm } from '../domain/alarm/types';
import { getDeps } from '../presentation/deps';
import { useNow } from '../presentation/hooks/useNow';
import { useAppStore } from '../presentation/stores/appStore';
import { colors, formatTime, radius, space, type } from '../presentation/theme';

export default function AlarmList() {
  const alarms = useAppStore((s) => s.alarms);
  const onboardingDone = useAppStore((s) => s.settings.onboardingDone);
  const toggle = useAppStore((s) => s.toggle);
  const duplicate = useAppStore((s) => s.duplicate);
  const deleteAlarm = useAppStore((s) => s.deleteAlarm);
  const now = useNow();
  const scheduled = useAppStore((s) => s.scheduled);
  const syncError = useAppStore((s) => s.syncError);
  const device = useAppStore((s) => s.device);
  const isNative = getDeps().native.kind === 'native';

  if (!onboardingDone) return <Redirect href="/onboarding" />;

  const next = nextAlarm(alarms, new Date(now));
  // The OS didn't accept some enabled alarm: say so loudly instead of showing a countdown that lies.
  const unscheduled = isNative ? alarms.filter((a) => a.enabled && !scheduled[a.id]) : [];
  // iOS 26+: without the Alarms (AlarmKit) permission the fallback notifications are silenced by the
  // ring/silent switch and Focus, which is exactly when an alarm clock must ring.
  const weakIos = isNative && device?.platform === 'ios' && device.alarmKitAvailable
    && Object.values(scheduled).some((i) => i.mechanism === 'notification_chain');
  const scheduleProblem = syncError
    ?? (unscheduled.length ? `${unscheduled.length} alarm(s) not scheduled with the system` : null)
    ?? (weakIos ? 'the Alarms permission is off, so silent mode or Focus can mute them' : null);

  const onToggle = async (a: Alarm, enabled: boolean) => {
    const result = await toggle(a.id, enabled);
    if (!result.ok && 'dismiss' in result) {
      Alert.alert(
        'Motion access needed',
        'This alarm is dismissed by walking, but Walk-Up cannot count steps yet. Allow motion access in Settings, or switch the alarm to the math challenge.',
        [{ text: 'OK' }, { text: 'Edit alarm', onPress: () => router.push(`/alarm/${a.id}`) }],
      );
    }
  };

  const onLongPress = (a: Alarm) =>
    Alert.alert(formatTime(a.hour, a.minute), a.label || undefined, [
      { text: 'Duplicate', onPress: () => duplicate(a.id) },
      { text: 'Delete', style: 'destructive', onPress: () => deleteAlarm(a.id) },
      { text: 'Cancel', style: 'cancel' },
    ]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: space(4) }}>
              <Pressable accessibilityLabel="Stats" onPress={() => router.push('/stats')}><Text style={styles.headerBtn}>Stats</Text></Pressable>
              <Pressable accessibilityLabel="Settings" onPress={() => router.push('/settings')}><Text style={styles.headerBtn}>Settings</Text></Pressable>
            </View>
          ),
        }}
      />
      <FlatList
        data={alarms}
        keyExtractor={(a) => a.id}
        contentContainerStyle={{ padding: space(5), gap: space(3), paddingBottom: 120 }}
        ListHeaderComponent={
          <View style={styles.hero}>
            {scheduleProblem ? (
              <Pressable onPress={() => router.push('/settings')} accessibilityRole="button"
                style={{ backgroundColor: colors.danger, borderRadius: 12, padding: space(3), marginBottom: space(3) }}>
                <Text style={[type.small, { color: '#fff', fontWeight: '700' }]}>⚠ Alarms may not ring: {scheduleProblem}</Text>
                <Text style={[type.small, { color: '#fff' }]}>Tap for diagnostics and a test alarm.</Text>
              </Pressable>
            ) : null}
            {next ? (
              <>
                <Text style={[type.label, { color: colors.primary }]}>Next alarm</Text>
                <Text style={[type.h1, { color: colors.text }]}>{formatCountdown(next.at.getTime() - now)}</Text>
                <Text style={[type.small, { color: colors.textDim }]}>
                  {formatTime(next.alarm.hour, next.alarm.minute)} · {next.alarm.stepGoal} steps to stop it
                </Text>
                {device?.platform === 'ios' ? (
                  <Text style={[type.small, { color: colors.textDim, marginTop: space(2) }]}>
                    Leave Walk-Up open in the background tonight (don&apos;t swipe it away) so it rings with no slider. If it&apos;s closed, the system alarm rings a minute later instead.
                  </Text>
                ) : null}
              </>
            ) : (
              <>
                <Text style={[type.h1, { color: colors.text }]}>No alarms on</Text>
                <Text style={[type.small, { color: colors.textDim }]}>Add one with the + button. You will have to walk to turn it off.</Text>
              </>
            )}
          </View>
        }
        renderItem={({ item: a }) => (
          <Pressable
            onPress={() => router.push(`/alarm/${a.id}`)}
            onLongPress={() => onLongPress(a)}
            accessibilityHint="Long press to duplicate or delete"
            style={({ pressed }) => [styles.row, !a.enabled && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[type.hero, { fontSize: 44, color: colors.text }]}>{formatTime(a.hour, a.minute)}</Text>
              <Text style={[type.small, { color: colors.textDim }]}>
                {[a.label, describeRepeat(a.repeat), a.dismissMethod === 'steps' ? `${a.stepGoal} steps` : 'Math challenge', a.escalation.skipToWar ? 'Straight to war' : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <Switch
              accessibilityLabel={`Alarm at ${formatTime(a.hour, a.minute)}`}
              value={a.enabled}
              onValueChange={(v) => onToggle(a, v)}
              trackColor={{ true: colors.primary, false: colors.border }}
              thumbColor="#fff"
            />
          </Pressable>
        )}
      />
      <Pressable accessibilityLabel="Add alarm" style={styles.fab} onPress={() => router.push('/alarm/new')}>
        <Text style={{ fontSize: 34, color: colors.primaryText, fontWeight: '800', marginTop: -2 }}>+</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  headerBtn: { ...type.body, color: colors.primary, fontWeight: '700' },
  hero: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space(5), gap: space(1), marginBottom: space(2), borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg, paddingVertical: space(3), paddingHorizontal: space(5), borderWidth: 1, borderColor: colors.border },
  fab: { position: 'absolute', right: space(6), bottom: space(10), width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', elevation: 6, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
});
