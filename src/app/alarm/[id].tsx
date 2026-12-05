import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { AlarmValidationError } from '../../domain/alarm/alarmFactory';
import { describeRepeat, formatCountdown, nextOccurrenceIgnoringEnabled } from '../../domain/alarm/schedule';
import { Alarm, RepeatPresets, STEP_GOAL_MAX, STEP_GOAL_MIN, Weekday } from '../../domain/alarm/types';
import { checkDismissable, masterCap, SAFE_VOLUME_CEILING } from '../../domain/safety/safety';
import { TimePicker } from '../../presentation/components/TimePicker';
import { Body, Button, Card, Chip, ChipRow, Label, Row, Screen, Stepper, Toggle } from '../../presentation/components/ui';
import { getDeps } from '../../presentation/deps';
import { useNow } from '../../presentation/hooks/useNow';
import { useAppStore } from '../../presentation/stores/appStore';
import { ringConfig, specFor } from '../../presentation/stores/planning';
import { colors, radius, space, type } from '../../presentation/theme';

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_ORDER: Weekday[] = [1, 2, 3, 4, 5, 6, 0];

const ERROR_TEXT: Record<AlarmValidationError, string> = {
  invalid_time: 'Pick a valid time.',
  step_goal_out_of_range: `Step goal must be between ${STEP_GOAL_MIN} and ${STEP_GOAL_MAX}.`,
  no_repeat_days: 'Pick at least one day, or choose "Once".',
  invalid_volume: 'Volume must be above 0%.',
};

export default function AlarmEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useAppStore();
  const existing = store.alarms.find((a) => a.id === id);
  const [draft, setDraft] = useState<Alarm>(() => existing ?? store.newAlarm());
  const isNew = !existing;
  const set = (patch: Partial<Alarm>) => setDraft((d) => ({ ...d, ...patch }));

  const caps = store.capabilities();
  const stepsOk = checkDismissable({ dismissMethod: 'steps' }, caps);
  const effectiveCap = masterCap(1, store.settings);
  const now = useNow();
  const next = useMemo(() => nextOccurrenceIgnoringEnabled(draft, new Date(now)), [draft, now]);

  const save = async () => {
    const result = await store.saveAlarm(draft);
    if (result.ok) return router.back();
    if ('errors' in result) return Alert.alert('Check this alarm', result.errors.map((e) => ERROR_TEXT[e]).join('\n'));
    Alert.alert('Walking is not available', 'Allow motion access, or use the math challenge for this alarm. Walk-Up never saves an alarm you cannot turn off.');
  };

  const preview = async () => {
    const { native } = getDeps();
    await native.startPreview(specFor(draft, store.settings), ringConfig(store.settings));
    router.push('/ring');
  };

  const toggleDay = (day: Weekday) => {
    const days = draft.repeat.kind === 'weekly' ? draft.repeat.days : [];
    const nextDays = days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort();
    set({ repeat: nextDays.length ? { kind: 'weekly', days: nextDays as Weekday[] } : RepeatPresets.once });
  };
  const selectedDays = draft.repeat.kind === 'weekly' ? draft.repeat.days : [];
  const repeatLabel = describeRepeat(draft.repeat);

  return (
    <Screen>
      <Stack.Screen options={{ title: isNew ? 'New alarm' : 'Edit alarm' }} />
      <Card style={{ alignItems: 'center', paddingVertical: space(6) }}>
        <TimePicker hour={draft.hour} minute={draft.minute} onChange={(hour, minute) => set({ hour, minute })} />
        {next ? <Text style={[type.small, { color: colors.textDim, marginTop: space(2) }]}>{formatCountdown(next.getTime() - now)}</Text> : null}
      </Card>

      <Card>
        <Label>Repeat · {repeatLabel}</Label>
        <ChipRow>
          <Chip label="Once" selected={draft.repeat.kind === 'once'} onPress={() => set({ repeat: RepeatPresets.once })} />
          <Chip label="Every day" selected={repeatLabel === 'Every day'} onPress={() => set({ repeat: RepeatPresets.daily })} />
          <Chip label="Weekdays" selected={repeatLabel === 'Weekdays'} onPress={() => set({ repeat: RepeatPresets.weekdays })} />
          <Chip label="Weekends" selected={repeatLabel === 'Weekends'} onPress={() => set({ repeat: RepeatPresets.weekends })} />
        </ChipRow>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: space(2) }}>
          {DAY_ORDER.map((d) => (
            <Chip key={d} label={DAY_LETTERS[d]} selected={selectedDays.includes(d)} onPress={() => toggleDay(d)} />
          ))}
        </View>
      </Card>

      <Card>
        <Label>Label</Label>
        <TextInput
          value={draft.label}
          onChangeText={(label) => set({ label })}
          placeholder="e.g. Gym, Work, Flight"
          placeholderTextColor={colors.textFaint}
          maxLength={40}
          style={{ ...type.body, color: colors.text, backgroundColor: colors.surfaceHigh, borderRadius: radius.md, padding: space(3) }}
        />
      </Card>

      <Card>
        <Label>How to turn it off</Label>
        <ChipRow>
          <Chip label="Walk" selected={draft.dismissMethod === 'steps'} disabled={!stepsOk.ok} onPress={() => set({ dismissMethod: 'steps' })} />
          <Chip label="Math challenge" selected={draft.dismissMethod === 'math'} onPress={() => set({ dismissMethod: 'math' })} />
        </ChipRow>
        {!stepsOk.ok ? (
          <View style={{ gap: space(2), marginTop: space(2) }}>
            <Body dim>
              {stepsOk.reason === 'pedometer_unavailable'
                ? 'This device has no step counter, so this alarm uses the math challenge.'
                : 'Walk-Up needs motion access to count your steps.'}
            </Body>
            {stepsOk.reason !== 'pedometer_unavailable' ? (
              <Button
                variant="secondary"
                title={stepsOk.reason === 'motion_permission_denied' ? 'Open settings' : 'Allow motion access'}
                onPress={async () => {
                  if (stepsOk.reason === 'motion_permission_denied') return getDeps().native.openSystemSettings('motion');
                  const r = await store.requestPermission('motion');
                  if (r === 'granted') set({ dismissMethod: 'steps' });
                }}
              />
            ) : null}
          </View>
        ) : null}
        {draft.dismissMethod === 'steps' ? (
          <>
            <Row label="Step goal" hint="Counted from the moment the alarm rings">
              <Stepper label="Step goal" value={draft.stepGoal} onChange={(stepGoal) => set({ stepGoal })} min={STEP_GOAL_MIN} max={STEP_GOAL_MAX} step={10} />
            </Row>
            <ChipRow>
              {[25, 50, 100, 250, 500, 1000].map((n) => (
                <Chip key={n} label={String(n)} selected={draft.stepGoal === n} onPress={() => set({ stepGoal: n })} />
              ))}
            </ChipRow>
          </>
        ) : (
          <Body dim>Solve 3 multiplication problems to stop the alarm.</Body>
        )}
      </Card>

      <Card>
        <Label>Escalation</Label>
        <ChipRow>
          {(['fast', 'normal', 'slow'] as const).map((speed) => (
            <Chip key={speed} label={speed[0].toUpperCase() + speed.slice(1)} selected={draft.escalation.speed === speed}
              onPress={() => set({ escalation: { ...draft.escalation, speed } })} disabled={draft.escalation.skipToWar} />
          ))}
        </ChipRow>
        <Body dim style={{ fontSize: 13 }}>
          {draft.escalation.skipToWar
            ? 'Starts in war mode immediately (after a 5-second fade-in).'
            : `Gentle, then annoyed, then alarmed, then war mode after ${{ fast: '1:30', normal: '3:00', slow: '6:00' }[draft.escalation.speed]}.`}
        </Body>
        <Toggle label="Skip straight to war mode" value={draft.escalation.skipToWar} onChange={(skipToWar) => set({ escalation: { ...draft.escalation, skipToWar } })} />
        <Toggle label="Flash screen and torch in war mode" hint={store.settings.photosensitivityMode ? 'Off: photosensitivity mode is on' : undefined}
          value={draft.flashEnabled && !store.settings.photosensitivityMode} disabled={store.settings.photosensitivityMode} onChange={(flashEnabled) => set({ flashEnabled })} />
        <Row label="Max volume" hint={effectiveCap < 1 ? `Limited to ${Math.round(effectiveCap * 100)}% by your safety cap` : undefined}>
          <Stepper label="Max volume" value={Math.round(draft.maxVolume * 100)} onChange={(v) => set({ maxVolume: v / 100 })} min={10}
            max={Math.round((store.settings.fullVolumeOptIn ? 1 : SAFE_VOLUME_CEILING) * 100)} step={5} format={(v) => `${v}%`} />
        </Row>
        <Text style={[type.small, { color: colors.textFaint }]}>Snooze isn’t available. Walking is the only way out.</Text>
      </Card>

      <Button variant="secondary" title="Preview alarm (10 s)" onPress={preview} />
      <Button title={isNew ? 'Save alarm' : 'Save changes'} onPress={save} />
      {!isNew ? (
        <View style={{ flexDirection: 'row', gap: space(3) }}>
          <Button style={{ flex: 1 }} variant="secondary" title="Duplicate" onPress={async () => { await store.duplicate(draft.id); router.back(); }} />
          <Button style={{ flex: 1 }} variant="danger" title="Delete" onPress={() =>
            Alert.alert('Delete alarm?', undefined, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: async () => { await store.deleteAlarm(draft.id); router.back(); } },
            ])} />
        </View>
      ) : null}
      {__DEV__ && getDeps().native.kind === 'simulator' ? (
        <Button variant="ghost" title="Dev: ring this alarm now" onPress={async () => {
          await getDeps().native.ringNow(specFor(draft, store.settings), ringConfig(store.settings));
        }} />
      ) : null}
    </Screen>
  );
}
