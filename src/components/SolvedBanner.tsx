import React from 'react';
import { Shuffle, Trophy } from 'lucide-react';
import { formatTime } from '../cube/cubeMath';

interface SolvedBannerProps {
  stats: {
    timeMs: number;
    moves: number;
    tps: number;
    isNewBest: boolean;
  };
  onScrambleAgain: () => void;
  onDismiss: () => void;
}

export const SolvedBanner: React.FC<SolvedBannerProps> = ({
  stats,
  onScrambleAgain,
  onDismiss,
}) => {
  return (
    <div className="pointer-events-auto mx-auto w-[min(92vw,420px)] rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-5 py-4 text-[var(--studio-text)] shadow-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            {stats.isNewBest && <Trophy className="h-4 w-4 text-amber-400" />}
            <span>{stats.isNewBest ? 'New personal best' : 'Cube solved'}</span>
          </div>
          <div className="mt-1 flex items-baseline gap-2.5 text-xs text-[var(--studio-muted)]">
            <span className="font-mono text-xl font-semibold text-[var(--studio-text)] tabular-nums">
              {formatTime(stats.timeMs)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{stats.moves} moves</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{stats.tps.toFixed(1)} tps</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[36px] whitespace-nowrap px-2 text-xs font-medium text-[var(--studio-muted)] hover:text-[var(--studio-text)]"
        >
          Close
        </button>
      </div>

      <button
        type="button"
        onClick={onScrambleAgain}
        className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--studio-accent)] text-sm font-semibold text-[var(--studio-accent-text)] transition-opacity active:opacity-85"
      >
        <Shuffle className="h-4 w-4" />
        Scramble again
      </button>
    </div>
  );
};
