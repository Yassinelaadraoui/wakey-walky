import { mulberry32 } from '../shared/rng';
import { StageId } from '../escalation/types';

/**
 * Motivating / sarcastic lines for the ring screen. Picked by stage and by how
 * far along the user is, rotated every ~8 seconds.
 */
const BY_STAGE: Record<StageId, string[]> = {
  gentle: [
    'Good morning, sunshine. Feet on the floor.',
    'Rise and shine. Mostly rise.',
    'The birds are up. Your turn.',
    'Gentle mode. Enjoy it while it lasts.',
  ],
  annoyed: [
    'The rooster is getting impatient.',
    'Still horizontal? Bold strategy.',
    'This is the polite version. It ends soon.',
    'Your bed is lying to you.',
  ],
  alarmed: [
    'Okay, now it is getting loud.',
    'Your neighbours would like you to walk.',
    'One minute until war mode. Just saying.',
    'Beep. Beep. Walk.',
  ],
  war: [
    'WAR MODE. Walk for your life.',
    'Incoming! Steps are your only cover.',
    'You did this to yourself.',
    'The only way out is on foot.',
  ],
};

const PROGRESS: { atLeast: number; lines: string[] }[] = [
  { atLeast: 0.9, lines: ['Almost there!', 'A few more steps!', 'So close you can taste the silence.'] },
  { atLeast: 0.5, lines: ['Halfway. Keep moving.', 'Over halfway. Do not stop now.'] },
  { atLeast: 0.1, lines: ['Nice, keep going.', 'That is the spirit. More steps.'] },
];

export const MESSAGE_ROTATE_MS = 8_000;

export function ringMessage(stage: StageId, progress: number, elapsedMs: number, seed = 0): string {
  const slot = Math.floor(elapsedMs / MESSAGE_ROTATE_MS);
  const rng = mulberry32((seed + slot * 2654435761) >>> 0);
  const tier = PROGRESS.find((p) => progress >= p.atLeast);
  // Once the user is making progress, alternate encouragement with stage taunts.
  const pool = tier && slot % 2 === 0 ? tier.lines : BY_STAGE[stage];
  return pool[Math.floor(rng() * pool.length)];
}

export const VICTORY_LINES = ["You're up! 🎉", 'Victory! 🎉', 'Silence earned. 🎉'];
