import { router } from 'expo-router';
import React, { useState } from 'react';
import { Alert, Share, Text } from 'react-native';
import {
  AUTO_STOP_MAX_MINUTES,
  AUTO_STOP_MIN_MINUTES,
  SAFE_VOLUME_CEILING,
} from '../domain/safety/safety';
import { PermissionList, reliabilityTips } from '../presentation/components/PermissionList';
import { Body, Button, Card, Label, Row, Screen, Stepper, Toggle } from '../presentation/components/ui';
import { getDeps } from '../presentation/deps';
import { useAppStore } from '../presentation/stores/appStore';
import { colors, type } from '../presentation/theme';

export default function Settings() {
  const settings = useAppStore((s) => s.settings);
  const device = useAppStore((s) => s.device);
  const update = useAppStore((s) => s.updateSettings);
  const scheduleTest = useAppStore((s) => s.scheduleTestAlarm);
  const [diag, setDiag] = useState<string | null>(null);
  const ceiling = settings.fullVolumeOptIn ? 100 : Math.round(SAFE_VOLUME_CEILING * 100);

  const setFullVolume = (on: boolean) => {
    if (!on) return update({ fullVolumeOptIn: false, globalMaxVolume: Math.min(settings.globalMaxVolume, SAFE_VOLUME_CEILING) });
    Alert.alert(
      'Allow full volume?',
      'War mode at 100% is extremely loud and can damage your hearing, especially with the phone near your head or through headphones. Walk-Up always plays through the phone speaker, but please keep it at a distance.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'I understand, allow 100%', style: 'destructive', onPress: () => update({ fullVolumeOptIn: true }) },
      ],
    );
  };

  const runTest = async () => {
    try {
      const at = await scheduleTest(60_000);
      Alert.alert('Test alarm set', `It will ring at ${new Date(at).toLocaleTimeString()}. Lock the phone (or close the app) and wait. Walk 20 steps to stop it.`);
    } catch (e) {
      Alert.alert('Could not set the test alarm', e instanceof Error ? e.message : String(e));
    }
  };

  const loadDiag = async () => setDiag(await getDeps().native.getDiagnostics());

  return (
    <Screen>
      <Card>
        <Label>Test and diagnostics</Label>
        <Body dim>Check that alarms really ring on this phone: the test uses the same system alarm as your real alarms.</Body>
        <Button title="Ring a test alarm in 1 minute" onPress={runTest} />
        <Button variant="ghost" title={diag === null ? 'Show diagnostics' : 'Refresh diagnostics'} onPress={loadDiag} />
        {diag !== null ? (
          <>
            <Text selectable style={[type.small, { color: colors.textDim, fontFamily: 'monospace', fontSize: 11 }]}>{diag || '(empty)'}</Text>
            <Button variant="ghost" title="Share diagnostics" onPress={() => Share.share({ message: diag })} />
            <Button variant="ghost" title="Clear log" onPress={async () => { await getDeps().native.clearDiagnostics(); await loadDiag(); }} />
          </>
        ) : null}
      </Card>

      <Card>
        <Label>Hearing safety</Label>
        <Row label="Volume cap" hint="No alarm can go louder than this">
          <Stepper label="Volume cap" value={Math.round(settings.globalMaxVolume * 100)} min={20} max={ceiling} step={5}
            format={(v) => `${v}%`} onChange={(v) => update({ globalMaxVolume: v / 100 })} />
        </Row>
        <Toggle label="Allow full volume" hint={`Without this, the cap stops at ${Math.round(SAFE_VOLUME_CEILING * 100)}%`} value={settings.fullVolumeOptIn} onChange={setFullVolume} />
        <Toggle label="Lower volume while walking" hint="Halves the volume while steps are being counted. Off by default." value={settings.lowerWhileWalking} onChange={(lowerWhileWalking) => update({ lowerWhileWalking })} />
      </Card>

      <Card>
        <Label>Safety stop</Label>
        <Toggle label="Auto-stop after a time limit" hint="Recommended. Protects you if the step sensor fails." value={settings.autoStopEnabled} onChange={(autoStopEnabled) => update({ autoStopEnabled })} />
        {settings.autoStopEnabled ? (
          <Row label="Time limit">
            <Stepper label="Auto-stop minutes" value={settings.autoStopMinutes} min={AUTO_STOP_MIN_MINUTES} max={AUTO_STOP_MAX_MINUTES} step={1}
              format={(v) => `${v} min`} onChange={(autoStopMinutes) => update({ autoStopMinutes })} />
          </Row>
        ) : null}
        <Text style={[type.small, { color: colors.textDim }]}>
          After 10 minutes of ringing, a small “Emergency stop” control appears on the alarm screen. Hold it for 10 seconds to stop the alarm. It is always available.
        </Text>
      </Card>

      <Card>
        <Label>Accessibility</Label>
        <Toggle label="Photosensitivity mode" hint="Turns off all screen and torch flashing" value={settings.photosensitivityMode} onChange={(photosensitivityMode) => update({ photosensitivityMode })} />
      </Card>

      <Card>
        <Label>Permissions</Label>
        <PermissionList />
      </Card>

      <Card>
        <Label>Reliability tips</Label>
        {reliabilityTips(device).map((t) => <Body key={t} dim>• {t}</Body>)}
      </Card>

      <Button variant="ghost" title="Show onboarding again" onPress={() => router.push('/onboarding')} />
      <Text style={[type.small, { color: colors.textFaint, textAlign: 'center' }]}>
        {getDeps().native.kind === 'simulator' ? 'Running with the dev simulator (no native alarm module).' : 'Native alarm engine active.'}
      </Text>
    </Screen>
  );
}
