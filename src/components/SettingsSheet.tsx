import React, { useState } from 'react';
import {
  Download,
  Moon,
  RotateCcw,
  Sun,
  Trophy,
  Vibrate,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatTime, type CubeSize } from '../cube/cubeMath';
import type { CubeFinish, StudioTheme } from '../cube/cubeMaterials';
import type { SolveRecord } from '../lib/storage';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  cubeSize: CubeSize;
  onChangeSize: (size: CubeSize) => void;
  finish: CubeFinish;
  onChangeFinish: (finish: CubeFinish) => void;
  theme: StudioTheme;
  onChangeTheme: (theme: StudioTheme) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  hapticsEnabled: boolean;
  onToggleHaptics: () => void;
  showMovePad: boolean;
  onToggleMovePad: () => void;
  bestTimes: Partial<Record<CubeSize, number>>;
  recentSolves: Partial<Record<CubeSize, SolveRecord[]>>;
  onResetCube: () => void;
}

const SIZES: CubeSize[] = [2, 3, 4];

const FINISH_OPTIONS: { id: CubeFinish; label: string; desc: string }[] = [
  { id: 'classic', label: 'Classic', desc: 'Glossy tiles' },
  { id: 'stickerless', label: 'Stickerless', desc: 'Satin shell' },
  { id: 'alloy', label: 'Alloy', desc: 'Brushed metal' },
];

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  onClose,
  cubeSize,
  onChangeSize,
  finish,
  onChangeFinish,
  theme,
  onChangeTheme,
  soundEnabled,
  onToggleSound,
  hapticsEnabled,
  onToggleHaptics,
  showMovePad,
  onToggleMovePad,
  bestTimes,
  recentSolves,
  onResetCube,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (!open) return null;

  const solves = recentSolves[cubeSize] ?? [];
  const best = bestTimes[cubeSize];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Cube Settings"
    >
      {/* Solid scrim without backdrop-filter to avoid WebGL stalls */}
      <button
        type="button"
        aria-label="Close settings"
        onClick={onClose}
        className="absolute inset-0 bg-black/55 transition-opacity"
      />

      <div
        className="relative z-10 flex max-h-[84vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--studio-border)] bg-[var(--studio-surface-solid)] text-[var(--studio-text)] shadow-2xl sm:rounded-3xl"
      >
        {/* Drag handle on mobile */}
        <div className="flex justify-center pt-3 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-[var(--studio-muted)]/35" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-3 pb-3 sm:pt-5">
          <h2 className="text-lg font-semibold tracking-tight">Cube & Studio</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--studio-muted)] transition-colors hover:bg-black/5 hover:text-[var(--studio-text)] dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-6">
          {/* Cube Size */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-[var(--studio-muted)]">
              Cube size
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-white/5">
              {SIZES.map((s) => {
                const active = cubeSize === s;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onChangeSize(s)}
                    className={`min-h-[44px] whitespace-nowrap rounded-lg text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[var(--studio-accent)] text-[var(--studio-accent-text)] shadow-sm'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                    }`}
                  >
                    {s} × {s}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Material Finish */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-[var(--studio-muted)]">
              Surface finish
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-white/5">
              {FINISH_OPTIONS.map((opt) => {
                const active = finish === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeFinish(opt.id)}
                    className={`flex min-h-[50px] flex-col items-center justify-center rounded-lg px-2 py-1.5 transition-colors ${
                      active
                        ? 'bg-[var(--studio-accent)] text-[var(--studio-accent-text)] shadow-sm'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                    }`}
                  >
                    <span className="whitespace-nowrap text-xs font-semibold">
                      {opt.label}
                    </span>
                    <span
                      className={`whitespace-nowrap text-[10px] ${
                        active ? 'opacity-80' : 'opacity-65'
                      }`}
                    >
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Theme */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-[var(--studio-muted)]">
              Studio theme
            </div>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-white/5">
              <button
                type="button"
                onClick={() => onChangeTheme('dark')}
                className={`flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors ${
                  theme === 'dark'
                    ? 'bg-[var(--studio-accent)] text-[var(--studio-accent-text)] shadow-sm'
                    : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                }`}
              >
                <Moon className="h-4 w-4" />
                Dark
              </button>
              <button
                type="button"
                onClick={() => onChangeTheme('light')}
                className={`flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors ${
                  theme === 'light'
                    ? 'bg-[var(--studio-accent)] text-[var(--studio-accent-text)] shadow-sm'
                    : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                }`}
              >
                <Sun className="h-4 w-4" />
                Light
              </button>
            </div>
          </section>

          {/* Toggles */}
          <section className="divide-y divide-[var(--studio-border)] border-t border-b border-[var(--studio-border)]">
            <button
              type="button"
              onClick={onToggleSound}
              className="flex min-h-[52px] w-full items-center justify-between py-2 text-left text-sm font-medium"
            >
              <span className="flex items-center gap-3">
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-[var(--studio-muted)]" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[var(--studio-muted)]" />
                )}
                Sound effects
              </span>
              <span className="text-xs text-[var(--studio-muted)]">
                {soundEnabled ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleHaptics}
              className="flex min-h-[52px] w-full items-center justify-between py-2 text-left text-sm font-medium"
            >
              <span className="flex items-center gap-3">
                <Vibrate className="h-4 w-4 text-[var(--studio-muted)]" />
                Haptic feedback
              </span>
              <span className="text-xs text-[var(--studio-muted)]">
                {hapticsEnabled ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleMovePad}
              className="flex min-h-[52px] w-full items-center justify-between py-2 text-left text-sm font-medium"
            >
              <span>Notation buttons (R, U, F, L, D, B)</span>
              <span className="text-xs text-[var(--studio-muted)]">
                {showMovePad ? 'Shown' : 'Hidden'}
              </span>
            </button>
          </section>

          {/* Records */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--studio-muted)]">
                <Trophy className="h-3.5 w-3.5" />
                Personal best ({cubeSize}×{cubeSize})
              </div>
              <div className="font-mono text-sm font-semibold tabular-nums">
                {best !== undefined ? formatTime(best) : '—'}
              </div>
            </div>

            {solves.length > 0 ? (
              <div className="divide-y divide-[var(--studio-border)] text-xs">
                {solves.slice(0, 4).map((rec, idx) => (
                  <div
                    key={`${rec.date}-${idx}`}
                    className="flex items-center justify-between py-1.5 text-[var(--studio-muted)]"
                  >
                    <span className="font-mono font-medium text-[var(--studio-text)] tabular-nums">
                      {formatTime(rec.timeMs)}
                    </span>
                    <span className="tabular-nums">{rec.moves} moves</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--studio-muted)]">
                Scramble and solve to record your best times.
              </p>
            )}
          </section>

          {/* Actions */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                onResetCube();
                onClose();
              }}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--studio-border)] text-sm font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
            >
              <RotateCcw className="h-4 w-4" />
              Reset to solved
            </button>

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--studio-accent)] text-sm font-semibold text-[var(--studio-accent-text)] transition-opacity active:opacity-85"
              >
                <Download className="h-4 w-4" />
                Install Cubix app
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--studio-border)] text-xs font-medium text-[var(--studio-muted)]"
              >
                <Download className="h-3.5 w-3.5" />
                Add to Home Screen on iOS
              </button>
            )}

            {showIOSGuide && (
              <p className="rounded-xl bg-black/5 px-3 py-2.5 text-xs leading-relaxed text-[var(--studio-muted)] dark:bg-white/5">
                Tap the Share button in Safari, then choose Add to Home Screen to launch Cubix full screen.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
