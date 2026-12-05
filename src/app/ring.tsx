import { router, usePreventRemove } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ringMessage } from '../domain/ring/messages';
import { checkAnswer, generateMathProblem, MATH_PROBLEMS_TO_SOLVE } from '../domain/safety/mathChallenge';
import { EMERGENCY_STOP_HOLD_MS, flashAllowed, PREVIEW_MAX_MS } from '../domain/safety/safety';
import { progress as stepProgress } from '../domain/steps/stepFilter';
import { ProgressRing } from '../presentation/components/ProgressRing';
import { getDeps } from '../presentation/deps';
import { useAppStore } from '../presentation/stores/appStore';
import { colors, formatDuration, radius, space, stageColors, stageNames, type } from '../presentation/theme';
import { RingSnapshot } from '../platform/types';

/**
 * Full-screen ring UI. Shows state pushed by the native ring session; it never
 * owns the alarm. No dismiss, snooze or close button: back, swipe and app
 * switching are ignored here and native keeps ringing regardless.
 */
export default function RingScreen() {
  const [s, setS] = useState<RingSnapshot | null>(null);
  const settings = useAppStore((st) => st.settings);
  const alarm = useAppStore((st) => st.alarms.find((a) => a.id === s?.alarmId));
  const { native } = getDeps();

  useEffect(() => {
    native.getActiveSession().then((snap) => (snap ? setS(snap) : router.replace('/')));
    const sub = native.addSessionListener(setS);
    return () => sub.remove();
  }, [native]);

  const active = !!s && (s.status === 'ringing' || s.status === 'interrupted');

  // Block every way of leaving while active.
  usePreventRemove(active, () => {});
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => active);
    return () => sub.remove();
  }, [active]);

  useEffect(() => {
    if (!s) return;
    if (s.status === 'victory' || (s.status === 'stopped' && s.stopReason !== 'preview')) router.replace('/victory');
    if (s.status === 'stopped' && s.stopReason === 'preview') {
      native.acknowledgeEnd();
      if (router.canGoBack()) router.back();
      else router.replace('/');
    }
  }, [s, native]);

  const war = s?.stage === 'war';
  const flash = war && flashAllowed(alarm?.flashEnabled ?? true, settings) && !s?.preview;
  const flashAnim = useFlash(!!flash);

  if (!s) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  const p = stepProgress(s.steps, s.stepGoal);
  const stageColor = stageColors[s.stage];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {flash ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: stageColor, opacity: flashAnim }]} /> : null}
      <SafeAreaView style={styles.wrap}>
        <View style={{ alignItems: 'center', gap: space(2) }}>
          <View style={[styles.badge, { borderColor: stageColor }]}>
            <Text style={[type.label, { color: stageColor, marginBottom: 0 }]}>{stageNames[s.stage]}</Text>
          </View>
          <Text style={[type.small, { color: colors.textDim }]}>
            {s.preview ? `Preview · stops in ${formatDuration(PREVIEW_MAX_MS - s.elapsedMs)}` : `Ringing for ${formatDuration(s.elapsedMs)}`}
            {s.status === 'interrupted' ? ' · paused for call' : ''}
          </Text>
        </View>

        {s.dismissMethod === 'steps' ? (
          <ProgressRing progress={p} color={stageColor}>
            <Text style={[type.hero, { color: colors.text, fontSize: 72 }]} accessibilityLabel={`${s.steps} of ${s.stepGoal} steps`}>
              {s.steps}
            </Text>
            <Text style={[type.h2, { color: colors.textDim }]}>/ {s.stepGoal} steps</Text>
          </ProgressRing>
        ) : (
          <MathPanel solved={s.mathSolved} seed={s.firedAt} onSolved={() => native.submitMathSolved(MATH_PROBLEMS_TO_SOLVE)} />
        )}

        <Text style={[type.h2, { color: colors.text, textAlign: 'center', minHeight: 56 }]}>
          {ringMessage(s.stage, p, s.elapsedMs, s.firedAt)}
        </Text>

        <View style={{ width: '100%', gap: space(3), alignItems: 'center' }}>
          <VolumeMeter gain={s.gain} color={stageColor} />
          {s.preview ? (
            <Pressable style={styles.previewBtn} onPress={() => native.dismissPreview()} accessibilityRole="button">
              <Text style={[type.h2, { color: colors.text }]}>Stop preview</Text>
            </Pressable>
          ) : null}
          {native.kind === 'simulator' && __DEV__ ? (
            <Pressable style={styles.devBtn} onPress={() => native.simulateSteps?.(5)}>
              <Text style={[type.small, { color: colors.textDim }]}>Dev: +5 fake steps</Text>
            </Pressable>
          ) : null}
          {s.emergencyAvailable ? <EmergencyStop onComplete={(ms) => native.emergencyStop(ms)} /> : null}
        </View>
      </SafeAreaView>
    </View>
  );
}

function useFlash(on: boolean) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on) {
      v.setValue(0);
      return;
    }
    // ~2.5 Hz, below the 3 Hz photosensitive-epilepsy guideline threshold.
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.55, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 280, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, v]);
  return v;
}

function VolumeMeter({ gain, color }: { gain: number; color: string }) {
  return (
    <View style={{ width: '70%', gap: space(1) }} accessibilityLabel={`Volume ${Math.round(gain * 100)} percent`}>
      <View style={{ height: 6, backgroundColor: colors.surfaceHigh, borderRadius: 3, overflow: 'hidden' }}>
        <View style={{ width: `${Math.round(gain * 100)}%`, height: '100%', backgroundColor: color }} />
      </View>
    </View>
  );
}

/** Tiny control, only after 10 min of ringing, needs a 10 s press-and-hold. */
function EmergencyStop({ onComplete }: { onComplete: (heldMs: number) => void }) {
  const [held, setHeld] = useState(0);
  const [pressing, setPressing] = useState(false);
  // The parent re-renders on every session tick, so keep the latest callback in a ref
  // instead of restarting the hold timer whenever its identity changes.
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);
  useEffect(() => {
    if (!pressing) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const ms = Date.now() - startedAt;
      setHeld(ms);
      if (ms >= EMERGENCY_STOP_HOLD_MS) {
        clearInterval(timer);
        setPressing(false);
        setHeld(0);
        onCompleteRef.current(ms);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [pressing]);
  const begin = () => setPressing(true);
  const end = () => {
    setPressing(false);
    setHeld(0);
  };
  return (
    <Pressable onPressIn={begin} onPressOut={end} accessibilityRole="button" accessibilityLabel="Emergency stop. Press and hold for 10 seconds." style={styles.emergency}>
      <Text style={[type.small, { color: colors.textFaint, fontSize: 11 }]}>
        {held > 0 ? `Keep holding… ${Math.ceil((EMERGENCY_STOP_HOLD_MS - held) / 1000)}s` : 'Emergency stop (hold 10 s)'}
      </Text>
    </Pressable>
  );
}

function MathPanel({ solved, seed, onSolved }: { solved: number; seed: number; onSolved: () => void }) {
  const problem = useMemo(() => generateMathProblem((seed + solved * 7919) >>> 0), [seed, solved]);
  const [input, setInput] = useState('');
  const [wrong, setWrong] = useState(false);
  return (
    <View style={{ alignItems: 'center', gap: space(3), width: '100%' }}>
      <Text style={[type.label, { color: colors.textDim }]}>Problem {Math.min(solved + 1, MATH_PROBLEMS_TO_SOLVE)} of {MATH_PROBLEMS_TO_SOLVE}</Text>
      <Text style={[type.hero, { color: colors.text, fontSize: 48 }]}>{problem.prompt}</Text>
      <TextInput
        value={input}
        onChangeText={(t) => { setInput(t); setWrong(false); }}
        keyboardType="numbers-and-punctuation"
        autoFocus
        placeholder="Answer"
        placeholderTextColor={colors.textFaint}
        onSubmitEditing={() => {
          if (checkAnswer(problem, input)) { setInput(''); onSolved(); } else setWrong(true);
        }}
        style={[styles.mathInput, wrong && { borderColor: colors.danger }]}
      />
      {wrong ? <Text style={[type.small, { color: colors.danger }]}>Nope. Try again.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'space-between', padding: space(6) },
  badge: { borderWidth: 2, borderRadius: radius.pill, paddingVertical: space(1), paddingHorizontal: space(4) },
  previewBtn: { backgroundColor: colors.surfaceHigh, borderRadius: radius.pill, paddingVertical: space(4), paddingHorizontal: space(10) },
  devBtn: { padding: space(2) },
  emergency: { padding: space(2), opacity: 0.7 },
  mathInput: { ...type.h1, color: colors.text, backgroundColor: colors.surfaceHigh, borderRadius: radius.md, padding: space(3), minWidth: 180, textAlign: 'center', borderWidth: 2, borderColor: 'transparent' },
});
