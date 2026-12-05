import React, { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Switch,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, space, type } from '../theme';

export function Screen({ children, scroll = true, style }: { children: ReactNode; scroll?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <SafeAreaView style={[styles.screen, style]} edges={['bottom', 'left', 'right']}>
      {scroll ? <ScrollView contentContainerStyle={styles.scroll}>{children}</ScrollView> : children}
    </SafeAreaView>
  );
}

export function Title({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[type.h1, { color: colors.text }, style]}>{children}</Text>;
}

export function Body({ children, dim, style }: { children: ReactNode; dim?: boolean; style?: StyleProp<TextStyle> }) {
  return <Text style={[type.body, { color: dim ? colors.textDim : colors.text, lineHeight: 22 }, style]}>{children}</Text>;
}

export function Label({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[type.label, { color: colors.textDim, marginBottom: space(2) }, style]}>{children}</Text>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  title, onPress, variant = 'primary', disabled, style, accessibilityLabel,
}: { title: string; onPress: () => void; variant?: ButtonVariant; disabled?: boolean; style?: StyleProp<ViewStyle>; accessibilityLabel?: string }) {
  const bg = { primary: colors.primary, secondary: colors.surfaceHigh, danger: colors.danger, ghost: 'transparent' }[variant];
  const fg = { primary: colors.primaryText, secondary: colors.text, danger: '#fff', ghost: colors.textDim }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 }, style]}
    >
      <Text style={[type.h2, { color: fg, fontSize: 17 }]}>{title}</Text>
    </Pressable>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, paddingRight: space(3) }}>
        <Text style={[type.body, { color: colors.text }]}>{label}</Text>
        {hint ? <Text style={[type.small, { color: colors.textDim, marginTop: 2 }]}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function Toggle({ value, onChange, label, hint, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <Row label={label} hint={hint}>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.primary, false: colors.border }}
        thumbColor="#fff"
      />
    </Row>
  );
}

export function Chip({ label, selected, onPress, disabled }: { label: string; selected?: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.chip, selected && { backgroundColor: colors.primary, borderColor: colors.primary }, disabled && { opacity: 0.4 }]}
    >
      <Text style={[type.small, { color: selected ? colors.primaryText : colors.text, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );
}

export function ChipRow({ children }: { children: ReactNode }) {
  return <View style={styles.chipRow}>{children}</View>;
}

/** +/- control used for step goal, volume and minutes (no extra slider dependency). */
export function Stepper({
  value, onChange, min, max, step, format = String, label,
}: { value: number; onChange: (v: number) => void; min: number; max: number; step: number; format?: (v: number) => string; label: string }) {
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  return (
    <View style={styles.stepper} accessibilityLabel={label} accessibilityValue={{ text: format(value) }}>
      <Pressable accessibilityLabel={`Decrease ${label}`} style={styles.stepBtn} onPress={() => onChange(clamp(value - step))} disabled={value <= min}>
        <Text style={[type.h2, { color: value <= min ? colors.textFaint : colors.text }]}>−</Text>
      </Pressable>
      <Text style={[type.h2, { color: colors.text, minWidth: 72, textAlign: 'center' }]}>{format(value)}</Text>
      <Pressable accessibilityLabel={`Increase ${label}`} style={styles.stepBtn} onPress={() => onChange(clamp(value + step))} disabled={value >= max}>
        <Text style={[type.h2, { color: value >= max ? colors.textFaint : colors.text }]}>+</Text>
      </Pressable>
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: space(5), paddingBottom: space(16), gap: space(4) },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space(4), borderWidth: 1, borderColor: colors.border, gap: space(2) },
  button: { borderRadius: radius.pill, paddingVertical: space(4), paddingHorizontal: space(6), alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: space(2) },
  chip: { paddingVertical: space(2), paddingHorizontal: space(3), borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceHigh },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceHigh, borderRadius: radius.pill },
  stepBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
