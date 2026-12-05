import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { DeviceInfo, PermissionKind, PermissionState, PermissionStatus } from '../../platform/types';
import { getDeps } from '../deps';
import { useAppStore } from '../stores/appStore';
import { colors, radius, space, type } from '../theme';

interface PermissionInfo {
  kind: PermissionKind;
  title: string;
  why: string;
  required: boolean;
  platforms: DeviceInfo['platform'][];
}

/** Every permission Walk-Up uses, with the plain-language reason (also used for store disclosures). */
export const PERMISSIONS: PermissionInfo[] = [
  { kind: 'motion', title: 'Motion & Fitness', why: 'Counts your steps while the alarm rings. Step data never leaves your phone.', required: true, platforms: ['ios', 'android', 'web'] },
  { kind: 'notifications', title: 'Notifications', why: 'Shows the alarm on your lock screen and keeps it going if the app is closed.', required: true, platforms: ['ios', 'android', 'web'] },
  { kind: 'alarmKit', title: 'Alarms (iOS 26+)', why: 'Lets Walk-Up ring like the built-in Clock app, even in silent mode.', required: true, platforms: ['ios'] },
  { kind: 'exactAlarms', title: 'Alarms & reminders', why: 'Lets Android ring the alarm at the exact minute.', required: true, platforms: ['android'] },
  { kind: 'fullScreenIntent', title: 'Full-screen alarm', why: 'Shows the step counter over the lock screen when the alarm rings.', required: true, platforms: ['android'] },
  { kind: 'batteryOptimization', title: 'Ignore battery optimization', why: 'Stops Android from killing Walk-Up overnight.', required: false, platforms: ['android'] },
  { kind: 'criticalAlerts', title: 'Critical alerts', why: 'Rings through Do Not Disturb (only if Apple grants this to Walk-Up).', required: false, platforms: ['ios'] },
];

const STATE_LABEL: Record<PermissionState, { text: string; color: string }> = {
  granted: { text: 'Allowed', color: colors.success },
  denied: { text: 'Open settings', color: colors.danger },
  undetermined: { text: 'Allow', color: colors.primary },
  unavailable: { text: 'Not available', color: colors.textFaint },
};

export function PermissionList({ only }: { only?: PermissionKind[] }) {
  const permissions = useAppStore((s) => s.permissions);
  const device = useAppStore((s) => s.device);
  const request = useAppStore((s) => s.requestPermission);
  const platform = device?.platform ?? 'web';
  const items = PERMISSIONS.filter((p) => p.platforms.includes(platform) && (!only || only.includes(p.kind)));

  return (
    <View style={{ gap: space(3) }}>
      {items.map((p) => {
        const state = (permissions as PermissionStatus | null)?.[p.kind] ?? 'undetermined';
        const label = STATE_LABEL[state];
        const onPress = () => {
          if (state === 'undetermined') request(p.kind);
          else if (state === 'denied') getDeps().native.openSystemSettings(p.kind);
        };
        return (
          <Pressable key={p.kind} onPress={onPress} disabled={state === 'granted' || state === 'unavailable'} accessibilityRole="button"
            style={{ backgroundColor: colors.surfaceHigh, borderRadius: radius.md, padding: space(4), flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { color: colors.text, fontWeight: '700' }]}>
                {p.title}{!p.required ? <Text style={{ color: colors.textDim, fontWeight: '500' }}> · recommended</Text> : null}
              </Text>
              <Text style={[type.small, { color: colors.textDim, marginTop: 2 }]}>{p.why}</Text>
            </View>
            <Text style={[type.small, { color: label.color, fontWeight: '800' }]}>{label.text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** OEM-specific advice for aggressive battery managers (see dontkillmyapp.com). */
export function reliabilityTips(device: DeviceInfo | null): string[] {
  const tips: string[] = [];
  if (device?.platform === 'ios') {
    tips.push(
      device.alarmKitAvailable
        ? 'Allow "Alarms" for Walk-Up so it rings even in silent mode and Focus.'
        : 'On iOS 25 and earlier, keep the ringer switch on and allow Time Sensitive notifications. Do not force-quit Walk-Up before bed.',
      'In Settings > Focus, allow Walk-Up notifications in your Sleep focus.',
    );
    return tips;
  }
  tips.push(
    'Allow "Alarms & reminders" and full-screen notifications.',
    'Exempt Walk-Up from battery optimization.',
    'Allow Walk-Up in Do Not Disturb exceptions (alarms usually pass through already).',
  );
  const maker = (device?.manufacturer ?? '').toLowerCase();
  if (maker.includes('xiaomi') || maker.includes('redmi') || maker.includes('poco')) {
    tips.push('Xiaomi: Settings > Apps > Walk-Up > Autostart ON, and Battery saver > No restrictions.');
  } else if (maker.includes('samsung')) {
    tips.push('Samsung: Settings > Battery > Background usage limits > Never sleeping apps > add Walk-Up.');
  } else if (maker.includes('huawei') || maker.includes('honor')) {
    tips.push('Huawei/Honor: Battery > App launch > Walk-Up > Manage manually, all toggles ON.');
  } else if (maker.includes('oneplus') || maker.includes('oppo') || maker.includes('realme')) {
    tips.push('OnePlus/OPPO/realme: Battery > Walk-Up > Allow background activity, and lock it in Recents.');
  }
  return tips;
}
