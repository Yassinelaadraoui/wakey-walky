import { StageId } from '../domain/escalation/types';

/** Dark, bold, playful. Dark theme is the default (and only) theme for now. */
export const colors = {
  bg: '#0B0B12',
  surface: '#161622',
  surfaceHigh: '#20202F',
  border: '#2C2C40',
  text: '#F5F5FA',
  textDim: '#9A9AB0',
  textFaint: '#5F5F78',
  primary: '#FFB800', // sunrise yellow
  primaryText: '#1A1300',
  accent: '#7C5CFF',
  success: '#2FD67B',
  danger: '#FF4D4D',
  warning: '#FF8A00',
};

export const stageColors: Record<StageId, string> = {
  gentle: '#7CC6FF',
  annoyed: '#FFB800',
  alarmed: '#FF8A00',
  war: '#FF2D2D',
};

export const stageNames: Record<StageId, string> = {
  gentle: 'Gentle Morning',
  annoyed: 'Annoyed',
  alarmed: 'Alarmed',
  war: 'WAR MODE',
};

export const space = (n: number) => n * 4;

export const radius = { sm: 8, md: 14, lg: 22, pill: 999 };

export const type = {
  hero: { fontSize: 64, fontWeight: '800' as const, letterSpacing: -2 },
  h1: { fontSize: 30, fontWeight: '800' as const, letterSpacing: -0.5 },
  h2: { fontSize: 20, fontWeight: '700' as const },
  body: { fontSize: 16, fontWeight: '500' as const },
  small: { fontSize: 13, fontWeight: '500' as const },
  label: { fontSize: 12, fontWeight: '700' as const, letterSpacing: 1, textTransform: 'uppercase' as const },
};

export function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
