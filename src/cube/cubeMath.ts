export type CubeSize = 2 | 3 | 4;

export type Axis = 'x' | 'y' | 'z';

export type FaceKey = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

export type StickerColorKey = 'R' | 'O' | 'W' | 'Y' | 'G' | 'B' | 'K';

export interface CubeMove {
  axis: Axis;
  /** Layer index along `axis` in grid coordinates:
   *  - 2x2: -0.5, +0.5
   *  - 3x3: -1, 0, +1
   *  - 4x4: -1.5, -0.5, +0.5, +1.5
   */
  layer: number;
  /** Quarter turns around +axis using right-hand rule: +1 (+90°), -1 (-90°), 2 (180°) */
  turns: 1 | -1 | 2;
  /** Optional display label (computed dynamically if omitted) */
  label?: string;
}

export interface CubieState {
  id: number;
  /** Exact grid position in cube-local coordinates */
  pos: [number, number, number];
  /** Sticker color assigned to each initial local face direction */
  initialStickers: Record<FaceKey, StickerColorKey>;
}

/**
 * Standard Western color scheme (WCA):
 *  +Y White (Up)
 *  -Y Yellow (Down)
 *  +Z Green (Front)
 *  -Z Blue (Back)
 *  +X Red (Right)
 *  -X Orange (Left)
 */
export const FACE_COLORS: Record<FaceKey, StickerColorKey> = {
  py: 'W',
  ny: 'Y',
  pz: 'G',
  nz: 'B',
  px: 'R',
  nx: 'O',
};

export const STICKER_HEX: Record<StickerColorKey, number> = {
  W: 0xf4f6f9,
  Y: 0xffd21a,
  G: 0x0ea64b,
  B: 0x165ee6,
  R: 0xdd2828,
  O: 0xf97316,
  K: 0x14171d,
};

export const STICKER_HEX_METALLIC: Record<StickerColorKey, number> = {
  W: 0xd9e0e8,
  Y: 0xe6b82e,
  G: 0x16a35e,
  B: 0x2563c9,
  R: 0xc9353b,
  O: 0xd96b27,
  K: 0x1f242c,
};

/** Returns exact valid layer coordinate values for a given cube size. */
export function getLayerCoords(size: CubeSize): number[] {
  const half = (size - 1) / 2;
  const coords: number[] = [];
  for (let i = 0; i < size; i++) {
    coords.push(i - half);
  }
  return coords;
}

/** Snaps a floating coordinate to the exact nearest layer value for `size`. */
export function snapLayerCoord(val: number, size: CubeSize): number {
  const offset = (size - 1) / 2;
  return Math.round(val + offset) - offset;
}

/** Returns the initial solved cubie descriptors for an NxNxN cube (outer shell only). */
export function createSolvedCubieDefs(size: CubeSize): CubieState[] {
  const coords = getLayerCoords(size);
  const max = coords[coords.length - 1];
  const cubies: CubieState[] = [];
  let id = 0;

  for (const x of coords) {
    for (const y of coords) {
      for (const z of coords) {
        const isOuter =
          Math.abs(x - max) < 0.01 ||
          Math.abs(x + max) < 0.01 ||
          Math.abs(y - max) < 0.01 ||
          Math.abs(y + max) < 0.01 ||
          Math.abs(z - max) < 0.01 ||
          Math.abs(z + max) < 0.01;
        if (!isOuter) continue;

        cubies.push({
          id: id++,
          pos: [x, y, z],
          initialStickers: {
            px: Math.abs(x - max) < 0.01 ? FACE_COLORS.px : 'K',
            nx: Math.abs(x + max) < 0.01 ? FACE_COLORS.nx : 'K',
            py: Math.abs(y - max) < 0.01 ? FACE_COLORS.py : 'K',
            ny: Math.abs(y + max) < 0.01 ? FACE_COLORS.ny : 'K',
            pz: Math.abs(z - max) < 0.01 ? FACE_COLORS.pz : 'K',
            nz: Math.abs(z + max) < 0.01 ? FACE_COLORS.nz : 'K',
          },
        });
      }
    }
  }

  return cubies;
}

/** Inverse of a cube move (undoes the turn cleanly). */
export function invertMove(move: CubeMove): CubeMove {
  const turns: 1 | -1 | 2 = move.turns === 2 ? 2 : move.turns === 1 ? -1 : 1;
  return {
    axis: move.axis,
    layer: move.layer,
    turns,
  };
}

/** Generates a human-friendly WCA-style notation string for a move. */
export function formatMove(move: CubeMove, size: CubeSize): string {
  const max = (size - 1) / 2;
  const isPosOuter = Math.abs(move.layer - max) < 0.01;
  const isNegOuter = Math.abs(move.layer + max) < 0.01;

  // Map outer faces to standard notation where clockwise looking AT the face is prime-less
  let base = '';
  let cwSign = -1; // right-hand rule sign for clockwise when looking from +axis

  if (move.axis === 'x') {
    if (isPosOuter) {
      base = 'R';
      cwSign = -1;
    } else if (isNegOuter) {
      base = 'L';
      cwSign = 1;
    } else {
      base = size === 3 ? 'M' : move.layer > 0 ? 'r' : 'l';
      cwSign = move.layer > 0 ? -1 : 1;
    }
  } else if (move.axis === 'y') {
    if (isPosOuter) {
      base = 'U';
      cwSign = -1;
    } else if (isNegOuter) {
      base = 'D';
      cwSign = 1;
    } else {
      base = size === 3 ? 'E' : move.layer > 0 ? 'u' : 'd';
      cwSign = move.layer > 0 ? -1 : 1;
    }
  } else {
    if (isPosOuter) {
      base = 'F';
      cwSign = -1;
    } else if (isNegOuter) {
      base = 'B';
      cwSign = 1;
    } else {
      base = size === 3 ? 'S' : move.layer > 0 ? 'f' : 'b';
      cwSign = move.layer > 0 ? -1 : 1;
    }
  }

  if (move.turns === 2) return `${base}2`;
  return move.turns === cwSign ? base : `${base}'`;
}

/** Generates a well-distributed scramble sequence for the given cube size. */
export function generateScramble(size: CubeSize): CubeMove[] {
  const length = size === 2 ? 11 : size === 3 ? 20 : 34;
  const axes: Axis[] = ['x', 'y', 'z'];
  const coords = getLayerCoords(size);
  // On 3x3 keep scrambles to outer faces (classic WCA feel); on 4x4 include inner slices
  const allowedLayers =
    size === 3
      ? [coords[0], coords[coords.length - 1]]
      : coords;

  const moves: CubeMove[] = [];
  let prevAxis: Axis | null = null;
  let prevPrevAxis: Axis | null = null;
  let prevLayer: number | null = null;

  for (let i = 0; i < length; i++) {
    let axis: Axis;
    let layer: number;

    do {
      axis = axes[Math.floor(Math.random() * axes.length)];
      layer = allowedLayers[Math.floor(Math.random() * allowedLayers.length)];
    } while (
      (axis === prevAxis && layer === prevLayer) ||
      (axis === prevAxis && axis === prevPrevAxis)
    );

    const turnRoll = Math.random();
    const turns: 1 | -1 | 2 = turnRoll < 0.38 ? 1 : turnRoll < 0.76 ? -1 : 2;
    const move: CubeMove = { axis, layer, turns };
    move.label = formatMove(move, size);
    moves.push(move);

    prevPrevAxis = prevAxis;
    prevAxis = axis;
    prevLayer = layer;
  }

  return moves;
}

/** Formats milliseconds into speedcube timer format: `SS.cc` or `MM:SS.cc`. */
export function formatTime(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const centis = Math.floor((clamped % 1000) / 10);
  const totalSec = Math.floor(clamped / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);

  const cc = String(centis).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');

  if (min > 0) {
    return `${min}:${ss}.${cc}`;
  }
  return `${ss}.${cc}`;
}
