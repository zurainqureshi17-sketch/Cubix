import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Redo2,
  Shuffle,
  SlidersHorizontal,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  CubeSceneManager,
  type CubeStatusSnapshot,
} from './cube/CubeSceneManager';
import { audioEngine } from './cube/audioEngine';
import { formatTime, type CubeSize } from './cube/cubeMath';
import type { CubeFinish, StudioTheme } from './cube/cubeMaterials';
import { loadPrefs, savePrefs, type PersistedPrefs } from './lib/storage';
import { SettingsSheet } from './components/SettingsSheet';
import { SolvedBanner } from './components/SolvedBanner';

const NOTATION_BUTTONS = [
  'R',
  "R'",
  'U',
  "U'",
  'F',
  "F'",
  'L',
  "L'",
  'D',
  "D'",
  'B',
  "B'",
];

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const managerRef = useRef<CubeSceneManager | null>(null);
  const prefsRef = useRef<PersistedPrefs>(loadPrefs());

  const [prefs, setPrefs] = useState<PersistedPrefs>(prefsRef.current);
  const [status, setStatus] = useState<CubeStatusSnapshot>({
    mode: 'idle',
    size: prefsRef.current.cubeSize,
    moves: 0,
    elapsedMs: 0,
    canUndo: false,
    canRedo: false,
    lastMoveLabel: null,
    isSolved: true,
    solveStats: null,
  });

  const [showHint, setShowHint] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showMovePad, setShowMovePad] = useState(false);
  const [solvedDismissed, setSolvedDismissed] = useState(false);

  // Sync Tailwind dark class & browser theme-color meta tag
  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        prefs.theme === 'dark' ? '#101318' : '#ebeef2'
      );
    }
  }, [prefs.theme]);

  // Sync audio & haptics engine flags
  useEffect(() => {
    audioEngine.soundEnabled = prefs.soundEnabled;
    audioEngine.hapticsEnabled = prefs.hapticsEnabled;
  }, [prefs.soundEnabled, prefs.hapticsEnabled]);

  const updatePrefs = useCallback(
    (updater: (prev: PersistedPrefs) => PersistedPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        prefsRef.current = next;
        savePrefs(next);
        return next;
      });
    },
    []
  );

  // Initialize isolated Three.js WebGL scene once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const initial = prefsRef.current;
    audioEngine.soundEnabled = initial.soundEnabled;
    audioEngine.hapticsEnabled = initial.hapticsEnabled;

    const manager = new CubeSceneManager(
      el,
      {
        size: initial.cubeSize,
        finish: initial.finish,
        theme: initial.theme,
      },
      {
        onStatusChange: (next) => {
          setStatus(next);
          if (next.mode === 'solved') {
            setSolvedDismissed(false);
          }
        },
        onFirstInteract: () => {
          setShowHint(false);
        },
        onRecordSolve: (size, timeMs, moves) => {
          const prevBest = prefsRef.current.bestTimes[size];
          const isNewBest = prevBest === undefined || timeMs < prevBest;
          updatePrefs((prev) => {
            const existingList = prev.recentSolves[size] ?? [];
            const updatedList = [
              { timeMs, moves, date: new Date().toISOString() },
              ...existingList,
            ].slice(0, 12);
            return {
              ...prev,
              bestTimes: {
                ...prev.bestTimes,
                [size]: isNewBest ? timeMs : prev.bestTimes[size],
              },
              recentSolves: {
                ...prev.recentSolves,
                [size]: updatedList,
              },
            };
          });
          return isNewBest;
        },
      }
    );

    managerRef.current = manager;

    return () => {
      manager.dispose();
      managerRef.current = null;
    };
  }, [updatePrefs]);

  // Keyboard shortcut 'H' to toggle Zen Mode dock collapse
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleChangeSize = (size: CubeSize) => {
    updatePrefs((p) => ({ ...p, cubeSize: size }));
    managerRef.current?.setSize(size);
  };

  const handleChangeFinish = (finish: CubeFinish) => {
    updatePrefs((p) => ({ ...p, finish }));
    managerRef.current?.setFinish(finish);
  };

  const handleChangeTheme = (theme: StudioTheme) => {
    updatePrefs((p) => ({ ...p, theme }));
    managerRef.current?.applyTheme(theme);
  };

  const handleToggleSound = () => {
    updatePrefs((p) => ({ ...p, soundEnabled: !p.soundEnabled }));
  };

  const handleToggleHaptics = () => {
    updatePrefs((p) => ({ ...p, hapticsEnabled: !p.hapticsEnabled }));
  };

  const isBusy = status.mode === 'scrambling' || status.mode === 'solving';
  const showSolvedCard =
    status.mode === 'solved' && status.solveStats && !solvedDismissed;

  const canAutoSolve =
    !isBusy && status.canUndo && !status.isSolved;

  const bestForSize = prefs.bestTimes[prefs.cubeSize];

  return (
    <div className="relative h-full w-full overflow-hidden bg-[var(--studio-bg)] text-[var(--studio-text)]">
      {/* Dedicated isolated WebGL canvas mount */}
      <div
        ref={mountRef}
        className="absolute inset-0 z-0 h-full w-full cursor-grab active:cursor-grabbing"
      />

      {/* Minimal Top App Bar (no backdrop-filter over WebGL) */}
      <header className="safe-top pointer-events-none absolute top-0 right-0 left-0 z-20 flex items-center justify-between gap-4 px-4 pb-2 sm:px-6">
        {/* Zone 1: Brand wordmark */}
        <div className="pointer-events-auto flex items-baseline gap-2">
          <h1 className="whitespace-nowrap text-xl font-bold tracking-tight">
            Cubix
          </h1>
          <span className="hidden text-xs font-medium text-[var(--studio-muted)] sm:inline">
            {prefs.cubeSize}×{prefs.cubeSize}
          </span>
        </div>

        {/* Zone 2: Live timer & quiet unboxed move counter */}
        <div className="pointer-events-none flex flex-col items-center">
          <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums leading-none sm:text-[26px]">
            {formatTime(status.elapsedMs)}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-[var(--studio-muted)] tabular-nums">
            <span>{status.moves} {status.moves === 1 ? 'move' : 'moves'}</span>
            {bestForSize !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span>Best {formatTime(bestForSize)}</span>
              </>
            )}
          </div>
        </div>

        {/* Zone 3: Quick utility icons (44px hitboxes) */}
        <div className="pointer-events-auto flex items-center gap-1">
          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={prefs.soundEnabled ? 'Mute sound' : 'Unmute sound'}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--studio-muted)] transition-colors hover:bg-black/5 hover:text-[var(--studio-text)] dark:hover:bg-white/10"
          >
            {prefs.soundEnabled ? (
              <Volume2 className="h-[19px] w-[19px]" />
            ) : (
              <VolumeX className="h-[19px] w-[19px]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => managerRef.current?.resetCamera()}
            aria-label="Reset camera view"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--studio-muted)] transition-colors hover:bg-black/5 hover:text-[var(--studio-text)] dark:hover:bg-white/10"
          >
            <Crosshair className="h-[19px] w-[19px]" />
          </button>
        </div>
      </header>

      {/* Solved Banner (positioned cleanly above bottom dock so spinning cube stays unobstructed) */}
      {showSolvedCard && status.solveStats && (
        <div className="pointer-events-none absolute right-0 bottom-28 left-0 z-30 flex justify-center px-4">
          <SolvedBanner
            stats={status.solveStats}
            onScrambleAgain={() => {
              setSolvedDismissed(true);
              managerRef.current?.scramble();
            }}
            onDismiss={() => setSolvedDismissed(true)}
          />
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Thumb-Zone First, Zero Viewport Occlusion) */}
      <div className="safe-bottom pointer-events-none absolute right-0 bottom-0 left-0 z-20 flex flex-col items-center px-3 sm:px-4">
        {/* Quiet gesture hint — fades out smoothly after first interaction */}
        {showHint && !dockCollapsed && (
          <p className="mb-2.5 text-center text-xs font-medium text-[var(--studio-muted)] transition-opacity duration-300">
            Swipe a slice to turn · Drag outside to rotate · Pinch to zoom
          </p>
        )}

        {/* Active state subtle label while scrambling/solving */}
        {isBusy && !dockCollapsed && (
          <p className="mb-2 text-center text-xs font-medium text-[var(--studio-muted)]">
            {status.mode === 'scrambling' ? 'Scrambling...' : 'Solving...'}
          </p>
        )}

        {/* Collapse / Expand Handle */}
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          aria-label={dockCollapsed ? 'Show controls' : 'Hide controls'}
          className="pointer-events-auto mb-1.5 flex h-7 items-center gap-1.5 rounded-t-xl border border-b-0 border-[var(--studio-border)] bg-[var(--studio-surface)] px-3.5 text-[11px] font-medium text-[var(--studio-muted)] transition-colors hover:text-[var(--studio-text)]"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Controls</span>
            </>
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Main Dock Panel */}
        <div
          className={`pointer-events-auto w-full max-w-[560px] transition-transform duration-200 ease-out ${
            dockCollapsed ? 'translate-y-[140%]' : 'translate-y-0'
          }`}
        >
          {/* Optional Notation Quick-Move Pad */}
          {showMovePad && (
            <div className="mb-2 grid grid-cols-6 gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-1.5 shadow-lg sm:grid-cols-12">
              {NOTATION_BUTTONS.map((label) => (
                <button
                  key={label}
                  type="button"
                  disabled={isBusy}
                  onClick={() => managerRef.current?.applyNotationMove(label)}
                  className="flex min-h-[38px] items-center justify-center rounded-lg font-mono text-xs font-semibold text-[var(--studio-text)] transition-colors hover:bg-black/5 active:bg-black/10 disabled:opacity-35 dark:hover:bg-white/10 dark:active:bg-white/15"
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Primary Action Bar */}
          <div className="flex items-center justify-between gap-1.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-1.5 shadow-xl sm:gap-2 sm:p-2">
            {/* Scramble Primary CTA */}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => managerRef.current?.scramble()}
              className="flex min-h-[46px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[var(--studio-accent)] px-3 text-sm font-semibold text-[var(--studio-accent-text)] transition-opacity active:opacity-85 disabled:opacity-45 sm:px-4"
            >
              <Shuffle className="h-4 w-4 shrink-0" />
              <span>Scramble</span>
            </button>

            {/* Auto-Solve */}
            <button
              type="button"
              disabled={!canAutoSolve}
              onClick={() => managerRef.current?.solve()}
              aria-label="Solve cube"
              className="flex min-h-[46px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-medium text-[var(--studio-text)] transition-colors hover:bg-black/5 active:bg-black/10 disabled:opacity-30 dark:hover:bg-white/10 sm:px-3.5"
            >
              <Wand2 className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Solve</span>
            </button>

            {/* Undo */}
            <button
              type="button"
              disabled={!status.canUndo}
              onClick={() => managerRef.current?.undo()}
              aria-label="Undo move"
              className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl text-[var(--studio-text)] transition-colors hover:bg-black/5 active:bg-black/10 disabled:opacity-30 dark:hover:bg-white/10"
            >
              <Undo2 className="h-[19px] w-[19px]" />
            </button>

            {/* Redo */}
            <button
              type="button"
              disabled={!status.canRedo}
              onClick={() => managerRef.current?.redo()}
              aria-label="Redo move"
              className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl text-[var(--studio-text)] transition-colors hover:bg-black/5 active:bg-black/10 disabled:opacity-30 dark:hover:bg-white/10"
            >
              <Redo2 className="h-[19px] w-[19px]" />
            </button>

            {/* Settings & Records Sheet Trigger */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cube settings and stats"
              className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl text-[var(--studio-text)] transition-colors hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/10"
            >
              <SlidersHorizontal className="h-[19px] w-[19px]" />
            </button>
          </div>
        </div>
      </div>

      {/* Settings & Stats Bottom Sheet */}
      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        cubeSize={prefs.cubeSize}
        onChangeSize={handleChangeSize}
        finish={prefs.finish}
        onChangeFinish={handleChangeFinish}
        theme={prefs.theme}
        onChangeTheme={handleChangeTheme}
        soundEnabled={prefs.soundEnabled}
        onToggleSound={handleToggleSound}
        hapticsEnabled={prefs.hapticsEnabled}
        onToggleHaptics={handleToggleHaptics}
        showMovePad={showMovePad}
        onToggleMovePad={() => setShowMovePad((v) => !v)}
        bestTimes={prefs.bestTimes}
        recentSolves={prefs.recentSolves}
        onResetCube={() => managerRef.current?.resetSolved()}
      />
    </div>
  );
}
