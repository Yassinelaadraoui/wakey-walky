import { router } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { DEFAULT_GLOBAL_MAX_VOLUME, SAFE_VOLUME_CEILING } from '../domain/safety/safety';
import { PermissionList, reliabilityTips } from '../presentation/components/PermissionList';
import { Body, Button, Card, Row, Screen, Stepper, Title, Toggle } from '../presentation/components/ui';
import { useAppStore } from '../presentation/stores/appStore';
import { colors, space, type } from '../presentation/theme';

const STEPS = ['welcome', 'hearing', 'motion', 'alarms', 'tips'] as const;
type Step = (typeof STEPS)[number];

export default function Onboarding() {
  const [step, setStep] = useState<Step>('welcome');
  const settings = useAppStore((s) => s.settings);
  const device = useAppStore((s) => s.device);
  const update = useAppStore((s) => s.updateSettings);
  const [accepted, setAccepted] = useState(settings.hearingWarningAccepted);
  const [cap, setCap] = useState(Math.round((settings.globalMaxVolume || DEFAULT_GLOBAL_MAX_VOLUME) * 100));

  const idx = STEPS.indexOf(step);
  const next = () => setStep(STEPS[Math.min(idx + 1, STEPS.length - 1)]);
  const finish = async () => {
    await update({ onboardingDone: true });
    router.replace('/');
  };

  return (
    <Screen>
      <View style={{ flexDirection: 'row', gap: space(2), marginTop: space(10) }}>
        {STEPS.map((s, i) => (
          <View key={s} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= idx ? colors.primary : colors.surfaceHigh }} />
        ))}
      </View>

      {step === 'welcome' ? (
        <>
          <Text style={{ fontSize: 80, marginTop: space(6) }}>🚶‍♂️⏰</Text>
          <Title style={{ fontSize: 40 }}>Walk-Up</Title>
          <Body>The alarm you can't snooze. It stops when you have walked enough steps, and not a second before.</Body>
          <Body dim>Ignore it, and it gets louder. Ignore it for three minutes, and it becomes war mode.</Body>
          <Button title="Let's go" onPress={next} />
        </>
      ) : null}

      {step === 'hearing' ? (
        <>
          <Title>⚠️ Protect your hearing</Title>
          <Body>War mode is extremely loud by design: explosions, sirens and gunfire. Set a volume cap that no alarm can go above.</Body>
          <Card>
            <Row label="Volume cap" hint={`You can raise it above ${Math.round(SAFE_VOLUME_CEILING * 100)}% later in Settings, with an extra confirmation.`}>
              <Stepper label="Volume cap" value={cap} min={20} max={Math.round(SAFE_VOLUME_CEILING * 100)} step={5} format={(v) => `${v}%`} onChange={setCap} />
            </Row>
            <Toggle label="I understand war mode is very loud" value={accepted} onChange={setAccepted} />
          </Card>
          <Button title="Continue" disabled={!accepted} onPress={async () => {
            await update({ hearingWarningAccepted: true, globalMaxVolume: cap / 100 });
            next();
          }} />
        </>
      ) : null}

      {step === 'motion' ? (
        <>
          <Title>👟 Count your steps</Title>
          <Body>Walk-Up uses your phone's motion sensor to count steps while the alarm is ringing. Nothing is uploaded: there is no account and no server.</Body>
          <PermissionList only={['motion']} />
          <Body dim>No step counter, or prefer not to allow it? You can still use Walk-Up with the math challenge instead.</Body>
          <Button title="Continue" onPress={next} />
        </>
      ) : null}

      {step === 'alarms' ? (
        <>
          <Title>🔔 Let it ring</Title>
          <Body>These let Walk-Up ring on time, over the lock screen, even when the app is closed.</Body>
          <PermissionList only={['notifications', 'alarmKit', 'exactAlarms', 'fullScreenIntent', 'batteryOptimization', 'criticalAlerts']} />
          <Button title="Continue" onPress={next} />
        </>
      ) : null}

      {step === 'tips' ? (
        <>
          <Title>✅ Make it bulletproof</Title>
          <Body>Phones try hard to save battery overnight. A few settings make sure your alarm always fires:</Body>
          <Card>
            {reliabilityTips(device).map((t) => <Body key={t} dim>• {t}</Body>)}
          </Card>
          <Text style={[type.small, { color: colors.textDim }]}>
            Safety net: if the step sensor ever fails, the alarm auto-stops after 15 minutes (you can change this), and an emergency stop appears after 10 minutes.
          </Text>
          <Button title="Set my first alarm" onPress={finish} />
        </>
      ) : null}
    </Screen>
  );
}
