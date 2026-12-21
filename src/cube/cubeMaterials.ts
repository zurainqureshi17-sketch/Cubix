import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  STICKER_HEX,
  STICKER_HEX_METALLIC,
  type StickerColorKey,
} from './cubeMath';

export type CubeFinish = 'classic' | 'stickerless' | 'alloy';
export type StudioTheme = 'dark' | 'light';

export interface CubeAssetBundle {
  bodyGeo: THREE.BufferGeometry;
  tileGeo: THREE.BufferGeometry;
  bodyMat: THREE.MeshPhysicalMaterial;
  coreMat: THREE.MeshStandardMaterial;
  tileMats: Record<StickerColorKey, THREE.MeshPhysicalMaterial>;
  shadowTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
  dispose: () => void;
}

/** Creates a subtle procedural micro-bead grain texture for ABS plastic bump/roughness. */
function createMicroGrainTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Deterministic pseudo-random grain for consistent material feel
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < data.length; i += 4) {
    const v = 112 + Math.floor(rand() * 32);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.min(maxAniso, 8);
  tex.needsUpdate = true;
  return tex;
}

/** Creates a smooth rounded-square tile geometry with chamfered bevels (ExtrudeGeometry). */
export function createRoundedTileGeometry(
  size: number,
  radius: number,
  depth: number,
  bevelSize: number
): THREE.BufferGeometry {
  const half = size / 2;
  const r = Math.min(radius, half * 0.48);
  const shape = new THREE.Shape();

  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r);
  shape.quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half);
  shape.quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r);
  shape.quadraticCurveTo(-half, -half, -half + r, -half);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelOffset: 0,
    bevelSegments: 3,
    curveSegments: 8,
  });

  // Shift so back face sits flush at z = 0 and protrudes along +Z
  geo.translate(0, 0, -depth * 0.35);
  geo.computeVertexNormals();
  return geo;
}

/** Generates a soft radial studio contact shadow map for grounding the cube. */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.04,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.58)');
  grad.addColorStop(0.32, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(0.68, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Creates a subtle radial floor glow/plinth canvas texture for visual depth. */
export function createFloorGlowTexture(theme: StudioTheme): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.02,
    size / 2,
    size / 2,
    size * 0.5
  );

  if (theme === 'dark') {
    grad.addColorStop(0.0, 'rgba(130, 155, 195, 0.16)');
    grad.addColorStop(0.45, 'rgba(82, 100, 130, 0.06)');
    grad.addColorStop(1.0, 'rgba(16, 19, 24, 0.0)');
  } else {
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.5, 'rgba(235, 238, 242, 0.3)');
    grad.addColorStop(1.0, 'rgba(235, 238, 242, 0.0)');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Creates a clean geometry + PBR material bundle for a specific cube finish. */
export function createCubeAssetBundle(
  finish: CubeFinish,
  maxAniso: number
): CubeAssetBundle {
  const bumpTex = createMicroGrainTexture(maxAniso);
  const shadowTex = createContactShadowTexture();

  // Cubie body: rounded speedcube block (sits at 0.965 unit pitch inside 1.0 grid)
  const bodyGeo = new RoundedBoxGeometry(0.955, 0.955, 0.955, 4, finish === 'stickerless' ? 0.125 : 0.095);

  // Florian-modded beveled tile cap
  const tileGeo =
    finish === 'stickerless'
      ? createRoundedTileGeometry(0.825, 0.125, 0.018, 0.022)
      : createRoundedTileGeometry(0.765, 0.115, 0.022, 0.016);

  const isAlloy = finish === 'alloy';
  const isStickerless = finish === 'stickerless';

  // Body material: contrasts in roughness/metalness against glossy tiles
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: isAlloy ? 0x262b35 : isStickerless ? 0x242832 : 0x15181e,
    roughness: isAlloy ? 0.34 : isStickerless ? 0.42 : 0.56,
    metalness: isAlloy ? 0.78 : 0.04,
    bumpMap: bumpTex,
    bumpScale: isAlloy ? 0.0025 : 0.004,
    clearcoat: isAlloy ? 0.25 : 0.12,
    clearcoatRoughness: 0.45,
  });

  // Internal speedcube spherical core & stalks (visible inside gaps during turns)
  const coreMat = new THREE.MeshStandardMaterial({
    color: isAlloy ? 0x8b95a5 : 0x3b4252,
    roughness: 0.28,
    metalness: 0.85,
  });

  const palette = isAlloy ? STICKER_HEX_METALLIC : STICKER_HEX;
  const tileMats = {} as Record<StickerColorKey, THREE.MeshPhysicalMaterial>;

  (Object.keys(palette) as StickerColorKey[]).forEach((key) => {
    const colorHex = palette[key];
    tileMats[key] = new THREE.MeshPhysicalMaterial({
      color: colorHex,
      roughness: isAlloy ? 0.22 : isStickerless ? 0.24 : 0.12,
      metalness: isAlloy ? 0.68 : 0.02,
      clearcoat: isAlloy ? 0.72 : isStickerless ? 0.82 : 1.0,
      clearcoatRoughness: isAlloy ? 0.18 : isStickerless ? 0.14 : 0.07,
      reflectivity: 0.9,
      envMapIntensity: isAlloy ? 1.35 : 1.0,
      // Subtle micro-bump only on satin/alloy so UV-coated classic tiles stay glassy
      bumpMap: isStickerless ? bumpTex : null,
      bumpScale: isStickerless ? 0.0012 : 0,
    });
  });

  return {
    bodyGeo,
    tileGeo,
    bodyMat,
    coreMat,
    tileMats,
    shadowTex,
    bumpTex,
    dispose: () => {
      bodyGeo.dispose();
      tileGeo.dispose();
      bodyMat.dispose();
      coreMat.dispose();
      Object.values(tileMats).forEach((m) => m.dispose());
      shadowTex.dispose();
      bumpTex.dispose();
    },
  };
}

/** Updates an existing bundle's materials cleanly when switching finish without rebuilding cubies. */
export function applyFinishToBundle(
  bundle: CubeAssetBundle,
  finish: CubeFinish
): void {
  const isAlloy = finish === 'alloy';
  const isStickerless = finish === 'stickerless';

  bundle.bodyMat.color.setHex(
    isAlloy ? 0x262b35 : isStickerless ? 0x242832 : 0x15181e
  );
  bundle.bodyMat.roughness = isAlloy ? 0.34 : isStickerless ? 0.42 : 0.56;
  bundle.bodyMat.metalness = isAlloy ? 0.78 : 0.04;
  bundle.bodyMat.bumpScale = isAlloy ? 0.0025 : 0.004;
  bundle.bodyMat.clearcoat = isAlloy ? 0.25 : 0.12;
  bundle.bodyMat.needsUpdate = true;

  bundle.coreMat.color.setHex(isAlloy ? 0x8b95a5 : 0x3b4252);
  bundle.coreMat.needsUpdate = true;

  const palette = isAlloy ? STICKER_HEX_METALLIC : STICKER_HEX;
  (Object.keys(palette) as StickerColorKey[]).forEach((key) => {
    const mat = bundle.tileMats[key];
    mat.color.setHex(palette[key]);
    mat.roughness = isAlloy ? 0.22 : isStickerless ? 0.24 : 0.12;
    mat.metalness = isAlloy ? 0.68 : 0.02;
    mat.clearcoat = isAlloy ? 0.72 : isStickerless ? 0.82 : 1.0;
    mat.clearcoatRoughness = isAlloy ? 0.18 : isStickerless ? 0.14 : 0.07;
    mat.envMapIntensity = isAlloy ? 1.35 : 1.0;
    mat.bumpMap = isStickerless ? bundle.bumpTex : null;
    mat.bumpScale = isStickerless ? 0.0012 : 0;
    mat.needsUpdate = true;
  });
}
