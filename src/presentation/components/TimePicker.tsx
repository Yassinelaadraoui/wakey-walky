import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, space, type } from '../theme';

/**
 * Big, thumb-friendly time picker built from up/down buttons. Avoids a native
 * picker dependency; Milestone 7 polish may swap in a wheel picker.
 */
export function TimePicker({ hour, minute, onChange }: { hour: number; minute: number; onChange: (h: number, m: number) => void }) {
  const wrap = (v: number, mod: number) => ((v % mod) + mod) % mod;
  const col = (value: number, mod: number, steps: number[], set: (v: number) => void, name: string) => (
    <View style={styles.col}>
      <View style={styles.btnRow}>
        {steps.map((s) => (
          <Pressable key={`+${s}`} accessibilityLabel={`${name} plus ${s}`} style={styles.btn} onPress={() => set(wrap(value + s, mod))}>
            <Text style={styles.btnText}>+{s}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[type.hero, { color: colors.text }]} accessibilityLabel={`${name} ${value}`}>
        {String(value).padStart(2, '0')}
      </Text>
      <View style={styles.btnRow}>
        {steps.map((s) => (
          <Pressable key={`-${s}`} accessibilityLabel={`${name} minus ${s}`} style={styles.btn} onPress={() => set(wrap(value - s, mod))}>
            <Text style={styles.btnText}>−{s}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
  return (
    <View style={styles.wrap}>
      {col(hour, 24, [1], (h) => onChange(h, minute), 'Hour')}
      <Text style={[type.hero, { color: colors.textDim }]}>:</Text>
      {col(minute, 60, [1, 5], (m) => onChange(hour, m), 'Minute')}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space(3) },
  col: { alignItems: 'center', gap: space(1) },
  btnRow: { flexDirection: 'row', gap: space(2) },
  btn: { backgroundColor: colors.surfaceHigh, borderRadius: radius.md, paddingVertical: space(2), paddingHorizontal: space(3) },
  btnText: { ...type.small, color: colors.text, fontWeight: '700' },
});
