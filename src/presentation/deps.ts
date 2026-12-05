import type { Repositories } from '../data/openDatabase';
import type { WalkUpNative } from '../platform/types';

/**
 * Tiny dependency container so stores can be unit tested with in-memory
 * repositories and the simulator instead of expo-sqlite and native modules.
 */
export interface Deps {
  repos: () => Promise<Repositories>;
  native: WalkUpNative;
  now: () => number;
  newId: () => string;
}

let deps: Deps | null = null;

export function setDeps(d: Deps): void {
  deps = d;
}

export function getDeps(): Deps {
  if (!deps) {
    // Lazy-load the real implementations so tests never import expo-sqlite.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getRepositories } = require('../data/openDatabase');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { walkUpNative } = require('../platform');
    deps = { repos: getRepositories, native: walkUpNative, now: Date.now, newId };
  }
  return deps;
}

export function newId(): string {
  const rand = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${Date.now().toString(36)}-${rand()}${rand()}`;
}
