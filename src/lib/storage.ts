import type { CubeSize } from '../cube/cubeMath';
import type { CubeFinish, StudioTheme } from '../cube/cubeMaterials';

export interface SolveRecord {
  timeMs: number;
  moves: number;
  date: string;
}

export interface PersistedPrefs {
  cubeSize: CubeSize;
  finish: CubeFinish;
  theme: StudioTheme;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  bestTimes: Partial<Record<CubeSize, number>>;
  recentSolves: Partial<Record<CubeSize, SolveRecord[]>>;
}

const STORAGE_KEY = 'cubix_prefs_v1';

const DEFAULT_PREFS: PersistedPrefs = {
  cubeSize: 3,
  finish: 'classic',
  theme: 'dark',
  soundEnabled: true,
  hapticsEnabled: true,
  bestTimes: {},
  recentSolves: {},
};

export function loadPrefs(): PersistedPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PersistedPrefs>;
    return {
      cubeSize:
        parsed.cubeSize === 2 || parsed.cubeSize === 3 || parsed.cubeSize === 4
          ? parsed.cubeSize
          : 3,
      finish:
        parsed.finish === 'classic' ||
        parsed.finish === 'stickerless' ||
        parsed.finish === 'alloy'
          ? parsed.finish
          : 'classic',
      theme: parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : 'dark',
      soundEnabled: parsed.soundEnabled !== false,
      hapticsEnabled: parsed.hapticsEnabled !== false,
      bestTimes: parsed.bestTimes && typeof parsed.bestTimes === 'object' ? parsed.bestTimes : {},
      recentSolves:
        parsed.recentSolves && typeof parsed.recentSolves === 'object' ? parsed.recentSolves : {},
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: PersistedPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
