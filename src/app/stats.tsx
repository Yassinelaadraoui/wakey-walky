import React, { useMemo } from 'react';
import { computeStats } from '../domain/stats/stats';
import { Text, View } from 'react-native';
import { Body, Card, Label, Screen } from '../presentation/components/ui';
import { useNow } from '../presentation/hooks/useNow';
import { useAppStore } from '../presentation/stores/appStore';
import { colors, formatDuration, space, type } from '../presentation/theme';

function Tile({ label, value, suffix }: { label: string; value: string; suffix?: string }) {
  return (
    <Card style={{ flex: 1, minWidth: '45%' }}>
      <Label>{label}</Label>
      <Text style={[type.h1, { color: colors.text }]}>
        {value}
        {suffix ? <Text style={[type.body, { color: colors.textDim }]}> {suffix}</Text> : null}
      </Text>
    </Card>
  );
}

export default function Stats() {
  const logs = useAppStore((s) => s.logs);
  // Derive here: a selector returning a fresh object would re-render forever in zustand v5.
  const now = useNow(60_000);
  const stats = useMemo(() => computeStats(logs, now), [logs, now]);
  const recent = [...logs].reverse().slice(0, 10);

  return (
    <Screen>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(3) }}>
        <Tile label="Current streak" value={`🔥 ${stats.currentStreak}`} suffix={stats.currentStreak === 1 ? 'day' : 'days'} />
        <Tile label="Best streak" value={String(stats.bestStreak)} suffix="days" />
        <Tile label="Avg steps" value={String(stats.averageSteps)} />
        <Tile label="Avg time to get up" value={formatDuration(stats.averageTimeToDismissMs)} />
        <Tile label="Wake-ups" value={`${stats.successfulWakeUps}/${stats.totalWakeUps}`} />
        <Tile label="Reached war mode" value={String(stats.warModeCount)} suffix="times" />
      </View>
      <Card>
        <Label>Recent</Label>
        {recent.length === 0 ? <Body dim>No wake-ups yet. Tomorrow is a new day.</Body> : null}
        {recent.map((l) => (
          <View key={l.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space(1) }}>
            <Text style={[type.body, { color: colors.text }]}>{new Date(l.firedAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
            <Text style={[type.body, { color: l.outcome === 'goal' || l.outcome === 'math' ? colors.success : colors.danger }]}>
              {l.outcome === 'goal' ? `${l.stepsTaken} steps · ${formatDuration(l.dismissedAt - l.firedAt)}`
                : l.outcome === 'math' ? `Math · ${formatDuration(l.dismissedAt - l.firedAt)}`
                : l.outcome === 'auto_stop' ? 'Auto-stopped' : 'Emergency stop'}
            </Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
