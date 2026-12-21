import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import {
  type Axis,
  type CubeMove,
  type CubeSize,
  type FaceKey,
  type StickerColorKey,
  STICKER_HEX,
  createSolvedCubieDefs,
  formatMove,
  generateScramble,
  invertMove,
  snapLayerCoord,
} from './cubeMath';
import {
  type CubeAssetBundle,
  type CubeFinish,
  type StudioTheme,
  applyFinishToBundle,
  createCubeAssetBundle,
  createFloorGlowTexture,
} from './cubeMaterials';
import { audioEngine } from './audioEngine';

export type GameMode = 'idle' | 'scrambling' | 'playing' | 'solving' | 'solved';

export interface CubeStatusSnapshot {
  mode: GameMode;
  size: CubeSize;
  moves: number;
  elapsedMs: number;
  canUndo: boolean;
  canRedo: boolean;
  lastMoveLabel: string | null;
  isSolved: boolean;
  solveStats: {
    timeMs: number;
    moves: number;
    tps: number;
    isNewBest: boolean;
  } | null;
}

export interface CubeCallbacks {
  onStatusChange: (status: CubeStatusSnapshot) => void;
  onFirstInteract: () => void;
  onRecordSolve: (size: CubeSize, timeMs: number, moves: number) => boolean;
}

interface CubieEntity {
  id: number;
  group: THREE.Group;
  pos: THREE.Vector3; // Exact integer/half-integer grid coordinates
  stickers: { localNormal: THREE.Vector3; color: StickerColorKey }[];
}

interface ActiveAnim {
  axis: Axis;
  layer: number;
  startAngle: number;
  targetAngle: number;
  elapsed: number;
  duration: number;
  cubies: CubieEntity[];
  kind: 'queue' | 'snap' | 'cancel' | 'scramble' | 'solve' | 'undo' | 'redo';
  move?: CubeMove;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  hitCubie: CubieEntity;
  hitPoint: THREE.Vector3;
  faceNormal: THREE.Vector3;
  locked: boolean;
  axis: Axis;
  axisSign: 1 | -1;
  layer: number;
  screenDir: THREE.Vector2;
  sliceCubies: CubieEntity[];
  angle: number;
  pxToRad: number;
}

interface ConfettiPiece {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  scale: number;
}

// Reusable module-scoped math helpers (zero GC inside animation loop)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _quatA = new THREE.Quaternion();
const _matA = new THREE.Matrix4();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);

const FACE_NORMALS: Record<FaceKey, THREE.Vector3> = {
  px: new THREE.Vector3(1, 0, 0),
  nx: new THREE.Vector3(-1, 0, 0),
  py: new THREE.Vector3(0, 1, 0),
  ny: new THREE.Vector3(0, -1, 0),
  pz: new THREE.Vector3(0, 0, 1),
  nz: new THREE.Vector3(0, 0, -1),
};

const CARDINAL_DIRS = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
];

const HERO_CAMERA_DIR = new THREE.Vector3(1.12, 0.88, 1.32).normalize();

function axisToVector(axis: Axis): THREE.Vector3 {
  return axis === 'x' ? _axisX : axis === 'y' ? _axisY : _axisZ;
}

function closestCardinal(v: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const az = Math.abs(v.z);
  if (ax >= ay && ax >= az) {
    return out.set(v.x >= 0 ? 1 : -1, 0, 0);
  }
  if (ay >= ax && ay >= az) {
    return out.set(0, v.y >= 0 ? 1 : -1, 0);
  }
  return out.set(0, 0, v.z >= 0 ? 1 : -1);
}

/** Orthogonalizes a quaternion to the exact nearest 90° grid rotation. */
function snapQuaternionToGrid(q: THREE.Quaternion): void {
  _matA.makeRotationFromQuaternion(q);
  const e = _matA.elements;
  // Snap each basis column to nearest cardinal unit vector
  for (let col = 0; col < 3; col++) {
    const i = col * 4;
    const x = e[i];
    const y = e[i + 1];
    const z = e[i + 2];
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const az = Math.abs(z);
    if (ax >= ay && ax >= az) {
      e[i] = x >= 0 ? 1 : -1;
      e[i + 1] = 0;
      e[i + 2] = 0;
    } else if (ay >= ax && ay >= az) {
      e[i] = 0;
      e[i + 1] = y >= 0 ? 1 : -1;
      e[i + 2] = 0;
    } else {
      e[i] = 0;
      e[i + 1] = 0;
      e[i + 2] = z >= 0 ? 1 : -1;
    }
  }
  q.setFromRotationMatrix(_matA);
}

/** Smooth magnetic speedcube settle curve with tiny realistic overshoot. */
function easeMagnetic(t: number): number {
  const c1 = 1.15;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** Crisp ease-out cubic for scramble / fast automated turns. */
function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export class CubeSceneManager {
  private container: HTMLElement;
  private callbacks: CubeCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;

  private cubeRoot: THREE.Group;
  private pivotGroup: THREE.Group;
  private internalCoreGroup: THREE.Group;
  private cubies: CubieEntity[] = [];
  private raycastTargets: THREE.Object3D[] = [];
  private bundle: CubeAssetBundle;

  private shadowMesh: THREE.Mesh;
  private floorGlowMesh: THREE.Mesh;
  private floorGlowTex: THREE.CanvasTexture | null = null;
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private fillSoftbox: THREE.RectAreaLight | null = null;
  private topSoftbox: THREE.RectAreaLight | null = null;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private activePointers = new Map<number, { x: number; y: number }>();
  private dragState: DragState | null = null;
  private lastBgTapTime = 0;

  private size: CubeSize;
  private finish: CubeFinish;
  private theme: StudioTheme;

  private mode: GameMode = 'idle';
  private moveHistory: CubeMove[] = [];
  private redoStack: CubeMove[] = [];
  private animQueue: {
    move: CubeMove;
    kind: ActiveAnim['kind'];
    duration: number;
  }[] = [];
  private activeAnim: ActiveAnim | null = null;

  private playerMoves = 0;
  private timerStarted = false;
  private timerStartPerf = 0;
  private elapsedMs = 0;
  private lastMoveLabel: string | null = null;
  private solveStats: CubeStatusSnapshot['solveStats'] = null;
  private hasInteracted = false;

  private cameraPresetTarget: THREE.Vector3 | null = null;
  private confettiMesh: THREE.InstancedMesh | null = null;
  private confettiPieces: ConfettiPiece[] = [];
  private confettiTime = 0;
  private celebrationSpinTime = 0;

  private frameId = 0;
  private lastTickPerf = 0;
  private isDisposed = false;
  private isLoopActive = false;
  private softwareBusy = false;
  private renderDirty = false;
  private resizeObserver: ResizeObserver;
  private statusEmitAccum = 0;
  private contextLost = false;

  constructor(
    container: HTMLElement,
    initialOpts: {
      size: CubeSize;
      finish: CubeFinish;
      theme: StudioTheme;
    },
    callbacks: CubeCallbacks
  ) {
    this.container = container;
    this.size = initialOpts.size;
    this.finish = initialOpts.finish;
    this.theme = initialOpts.theme;
    this.callbacks = callbacks;

    this.isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // Studio RoomEnvironment reflections (mandatory for crisp clearcoat / metalness)
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmremGenerator.fromScene(
      new RoomEnvironment(),
      0.04
    ).texture;
    pmremGenerator.dispose();

    this.camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    this.positionCameraHero(width, height, true);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.85;
    this.controls.minDistance = 4.2;
    this.controls.maxDistance = 15.5;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };

    this.controls.addEventListener('start', () => {
      this.cameraPresetTarget = null;
      this.scheduleTick();
    });
    this.controls.addEventListener('change', () => {
      if (!this.isLoopActive) this.requestRender();
    });

    // Studio 3-point lighting rig + optional RectAreaLight softboxes on real GPUs
    this.hemiLight = new THREE.HemisphereLight(0xdceaff, 0x202632, 0.95);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff7ea, 2.25);
    this.keyLight.position.set(5.5, 9.0, 6.2);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 25;
    const d = 4.5;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xc8ddff, 1.05);
    this.rimLight.position.set(-6.0, 4.5, -5.5);
    this.scene.add(this.rimLight);

    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      this.topSoftbox = new THREE.RectAreaLight(0xffffff, 2.4, 5, 5);
      this.topSoftbox.position.set(0, 7.5, 2.0);
      this.topSoftbox.lookAt(0, 0, 0);
      this.scene.add(this.topSoftbox);

      this.fillSoftbox = new THREE.RectAreaLight(0xdce8ff, 1.6, 4.5, 4.5);
      this.fillSoftbox.position.set(-6.5, 2.0, 4.0);
      this.fillSoftbox.lookAt(0, 0, 0);
      this.scene.add(this.fillSoftbox);
    }

    // Cube hierarchy
    this.cubeRoot = new THREE.Group();
    this.scene.add(this.cubeRoot);

    this.pivotGroup = new THREE.Group();
    this.cubeRoot.add(this.pivotGroup);

    this.internalCoreGroup = new THREE.Group();
    this.cubeRoot.add(this.internalCoreGroup);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.bundle = createCubeAssetBundle(this.finish, maxAniso);

    // Subtle studio floor glow + radial contact shadow directly beneath the cube
    this.floorGlowTex = createFloorGlowTexture(this.theme);
    this.floorGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshBasicMaterial({
        map: this.floorGlowTex,
        transparent: true,
        depthWrite: false,
      })
    );
    this.floorGlowMesh.rotation.x = -Math.PI / 2;
    this.floorGlowMesh.position.y = -2.65;
    this.scene.add(this.floorGlowMesh);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 5.6),
      new THREE.MeshBasicMaterial({
        map: this.bundle.shadowTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = -2.62;
    this.scene.add(this.shadowMesh);

    this.applyTheme(this.theme);
    this.rebuildCube(this.size);
    this.initConfettiPool();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.emitStatus();
    this.requestRender();
  }

  private getHeroDistance(width: number, height: number): number {
    const aspect = width / Math.max(height, 1);
    // Keep the cube filling ~50–58% of the viewport comfortably on both portrait Android & desktop
    const baseDist = aspect < 0.78 ? 9.6 : aspect < 1.0 ? 8.6 : 7.4;
    return baseDist;
  }

  private positionCameraHero(
    width: number,
    height: number,
    instant: boolean
  ): void {
    const dist = this.getHeroDistance(width, height);
    const target = HERO_CAMERA_DIR.clone().multiplyScalar(dist);
    if (instant) {
      this.camera.position.copy(target);
      this.camera.lookAt(0, 0, 0);
    } else {
      this.cameraPresetTarget = target;
      this.scheduleTick();
    }
  }

  public resetCamera(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.positionCameraHero(width, height, false);
  }

  public applyTheme(theme: StudioTheme): void {
    this.theme = theme;
    const isDark = theme === 'dark';
    const bgHex = isDark ? 0x101318 : 0xebeef2;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, 0.022);

    this.hemiLight.color.setHex(isDark ? 0xd8e6ff : 0xffffff);
    this.hemiLight.groundColor.setHex(isDark ? 0x1c212c : 0xbac3d0);
    this.hemiLight.intensity = isDark ? 0.92 : 1.15;

    this.keyLight.intensity = isDark ? 2.25 : 1.95;
    this.rimLight.intensity = isDark ? 1.1 : 0.75;

    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = isDark
      ? 0.62
      : 0.34;

    if (this.floorGlowTex) this.floorGlowTex.dispose();
    this.floorGlowTex = createFloorGlowTexture(theme);
    const glowMat = this.floorGlowMesh.material as THREE.MeshBasicMaterial;
    glowMat.map = this.floorGlowTex;
    glowMat.needsUpdate = true;

    this.requestRender();
  }

  public setFinish(finish: CubeFinish): void {
    if (this.finish === finish) return;
    this.finish = finish;
    applyFinishToBundle(this.bundle, finish);
    this.requestRender();
  }

  public setSize(size: CubeSize): void {
    if (this.size === size && this.cubies.length > 0) return;
    this.size = size;
    this.resetInternalState();
    this.rebuildCube(size);
    this.emitStatus();
    this.requestRender();
  }

  private resetInternalState(): void {
    this.animQueue = [];
    this.activeAnim = null;
    this.dragState = null;
    this.controls.enabled = true;
    this.moveHistory = [];
    this.redoStack = [];
    this.playerMoves = 0;
    this.timerStarted = false;
    this.elapsedMs = 0;
    this.lastMoveLabel = null;
    this.solveStats = null;
    this.mode = 'idle';
    this.celebrationSpinTime = 0;
    this.confettiTime = 0;
    this.cubeRoot.rotation.set(0, 0, 0);
    this.pivotGroup.rotation.set(0, 0, 0);
    if (this.confettiMesh) this.confettiMesh.visible = false;
  }

  private rebuildCube(size: CubeSize): void {
    // Detach existing cubies and core parts
    this.cubies.forEach((c) => {
      c.group.parent?.remove(c.group);
    });
    this.cubies = [];
    this.raycastTargets = [];

    while (this.internalCoreGroup.children.length > 0) {
      const child = this.internalCoreGroup.children[0];
      this.internalCoreGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }

    // Scale entire cube to normalized ~3.0 world units across for consistent camera framing
    const scale = 3.0 / size;
    this.cubeRoot.scale.setScalar(scale);

    // Internal mechanical speedcube sphere & 6-axis stalks (visible inside gaps during turns)
    const coreRadius = size === 2 ? 0.52 : size === 3 ? 0.85 : 1.15;
    const coreSphere = new THREE.Mesh(
      new THREE.SphereGeometry(coreRadius, 20, 16),
      this.bundle.coreMat
    );
    this.internalCoreGroup.add(coreSphere);

    const stalkGeo = new THREE.CylinderGeometry(0.14, 0.14, size * 0.82, 10);
    const stalkX = new THREE.Mesh(stalkGeo, this.bundle.coreMat);
    stalkX.rotation.z = Math.PI / 2;
    this.internalCoreGroup.add(stalkX);
    const stalkY = new THREE.Mesh(stalkGeo, this.bundle.coreMat);
    this.internalCoreGroup.add(stalkY);
    const stalkZ = new THREE.Mesh(stalkGeo, this.bundle.coreMat);
    stalkZ.rotation.x = Math.PI / 2;
    this.internalCoreGroup.add(stalkZ);

    // Build rounded outer shell cubies with chamfered Florian tiles
    const defs = createSolvedCubieDefs(size);
    const faceOffset = 0.472;

    for (const def of defs) {
      const group = new THREE.Group();
      group.position.set(def.pos[0], def.pos[1], def.pos[2]);

      const body = new THREE.Mesh(this.bundle.bodyGeo, this.bundle.bodyMat);
      body.castShadow = !this.isSoftwareGl;
      body.receiveShadow = !this.isSoftwareGl;
      body.userData.cubieId = def.id;
      group.add(body);
      this.raycastTargets.push(body);

      const stickers: CubieEntity['stickers'] = [];

      (Object.keys(def.initialStickers) as FaceKey[]).forEach((fk) => {
        const colorKey = def.initialStickers[fk];
        if (colorKey === 'K') return;

        const tile = new THREE.Mesh(
          this.bundle.tileGeo,
          this.bundle.tileMats[colorKey]
        );
        tile.castShadow = false;
        tile.receiveShadow = !this.isSoftwareGl;
        tile.userData.cubieId = def.id;

        if (fk === 'px') {
          tile.position.set(faceOffset, 0, 0);
          tile.rotation.y = Math.PI / 2;
        } else if (fk === 'nx') {
          tile.position.set(-faceOffset, 0, 0);
          tile.rotation.y = -Math.PI / 2;
        } else if (fk === 'py') {
          tile.position.set(0, faceOffset, 0);
          tile.rotation.x = -Math.PI / 2;
        } else if (fk === 'ny') {
          tile.position.set(0, -faceOffset, 0);
          tile.rotation.x = Math.PI / 2;
        } else if (fk === 'pz') {
          tile.position.set(0, 0, faceOffset);
        } else if (fk === 'nz') {
          tile.position.set(0, 0, -faceOffset);
          tile.rotation.y = Math.PI;
        }

        group.add(tile);
        this.raycastTargets.push(tile);
        stickers.push({
          localNormal: FACE_NORMALS[fk].clone(),
          color: colorKey,
        });
      });

      this.cubeRoot.add(group);
      this.cubies.push({
        id: def.id,
        group,
        pos: new THREE.Vector3(def.pos[0], def.pos[1], def.pos[2]),
        stickers,
      });
    }

    // Ground the shadow smoothly below cube bottom
    const shadowScale = size === 2 ? 4.8 : size === 3 ? 5.2 : 5.4;
    this.shadowMesh.scale.setScalar(shadowScale / 5.6);
  }

  private initConfettiPool(): void {
    const count = 84;
    const geo = new THREE.BoxGeometry(0.16, 0.16, 0.03);
    const mat = new THREE.MeshPhysicalMaterial({
      roughness: 0.2,
      metalness: 0.15,
      clearcoat: 0.9,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.visible = false;

    const palette = [
      STICKER_HEX.W,
      STICKER_HEX.Y,
      STICKER_HEX.G,
      STICKER_HEX.B,
      STICKER_HEX.R,
      STICKER_HEX.O,
    ];
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      col.setHex(palette[i % palette.length]);
      mesh.setColorAt(i, col);
      this.confettiPieces.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: 0.7 + Math.random() * 0.7,
      });
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    this.confettiMesh = mesh;
    this.scene.add(mesh);
  }

  private triggerConfettiBurst(): void {
    if (!this.confettiMesh) return;
    this.confettiMesh.visible = true;
    this.confettiTime = 3.2;

    for (const p of this.confettiPieces) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.75 + 0.1;
      const speed = 2.6 + Math.random() * 4.4;
      p.pos.set(0, 0.2, 0);
      p.vel.set(
        Math.sin(phi) * Math.cos(theta) * speed,
        Math.cos(phi) * speed + 2.4,
        Math.sin(phi) * Math.sin(theta) * speed
      );
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
    }
    this.scheduleTick();
  }

  /** Checks if every outer face has uniform sticker color. */
  public checkIsSolved(): boolean {
    if (this.cubies.length === 0) return true;

    for (const dir of CARDINAL_DIRS) {
      let expected: StickerColorKey | null = null;
      for (const cubie of this.cubies) {
        for (const s of cubie.stickers) {
          _vecA.copy(s.localNormal).applyQuaternion(cubie.group.quaternion);
          if (_vecA.dot(dir) > 0.92) {
            if (expected === null) {
              expected = s.color;
            } else if (expected !== s.color) {
              return false;
            }
          }
        }
      }
    }
    return true;
  }

  public scramble(): void {
    if (this.activeAnim || this.dragState) {
      this.finishActiveAnimImmediately();
    }
    audioEngine.unlock();
    this.markInteracted();

    // If cube is currently solved or in solved celebration, reset history cleanly
    this.animQueue = [];
    this.redoStack = [];
    this.playerMoves = 0;
    this.timerStarted = false;
    this.elapsedMs = 0;
    this.solveStats = null;
    this.celebrationSpinTime = 0;
    this.confettiTime = 0;
    this.cubeRoot.rotation.set(0, 0, 0);
    if (this.confettiMesh) this.confettiMesh.visible = false;

    const moves = generateScramble(this.size);
    this.mode = 'scrambling';

    // Crisp, brisk scramble duration per turn
    const perMoveDuration = this.size === 2 ? 0.085 : this.size === 3 ? 0.075 : 0.06;
    for (const move of moves) {
      this.animQueue.push({
        move,
        kind: 'scramble',
        duration: move.turns === 2 ? perMoveDuration * 1.25 : perMoveDuration,
      });
    }

    this.emitStatus();
    this.scheduleTick();
  }

  public solve(): void {
    if (this.mode === 'solving' || this.mode === 'scrambling') return;
    if (this.activeAnim || this.dragState) return;
    if (this.moveHistory.length === 0) return;

    audioEngine.unlock();
    this.markInteracted();

    // Build simplified reverse sequence so auto-solve feels clean & fast
    const reversed: CubeMove[] = [];
    for (let i = this.moveHistory.length - 1; i >= 0; i--) {
      const inv = invertMove(this.moveHistory[i]);
      const last = reversed[reversed.length - 1];
      if (last && last.axis === inv.axis && Math.abs(last.layer - inv.layer) < 0.01) {
        const mod = (((last.turns + inv.turns) % 4) + 4) % 4;
        if (mod === 0) {
          reversed.pop();
        } else {
          const turns: 1 | -1 | 2 = mod === 1 ? 1 : mod === 2 ? 2 : -1;
          reversed[reversed.length - 1] = { axis: last.axis, layer: last.layer, turns };
        }
      } else {
        reversed.push(inv);
      }
    }

    if (reversed.length === 0) return;

    this.mode = 'solving';
    this.timerStarted = false;
    this.redoStack = [];
    this.solveStats = null;
    this.animQueue = reversed.map((move) => ({
      move,
      kind: 'solve',
      duration: this.size === 4 ? 0.085 : 0.11,
    }));

    this.emitStatus();
    this.scheduleTick();
  }

  public undo(): void {
    if (this.activeAnim || this.dragState || this.animQueue.length > 0) return;
    if (this.mode === 'scrambling' || this.mode === 'solving') return;
    if (this.moveHistory.length === 0) return;

    audioEngine.unlock();
    const last = this.moveHistory.pop()!;
    this.redoStack.push(last);
    const inv = invertMove(last);
    inv.label = formatMove(inv, this.size);

    if (this.playerMoves > 0) this.playerMoves -= 1;
    this.animQueue.push({ move: inv, kind: 'undo', duration: 0.16 });
    this.emitStatus();
    this.scheduleTick();
  }

  public redo(): void {
    if (this.activeAnim || this.dragState || this.animQueue.length > 0) return;
    if (this.mode === 'scrambling' || this.mode === 'solving') return;
    if (this.redoStack.length === 0) return;

    audioEngine.unlock();
    const next = this.redoStack.pop()!;
    next.label = formatMove(next, this.size);
    this.moveHistory.push(next);
    this.playerMoves += 1;
    this.animQueue.push({ move: next, kind: 'redo', duration: 0.16 });
    this.emitStatus();
    this.scheduleTick();
  }

  public resetSolved(): void {
    this.resetInternalState();
    this.rebuildCube(this.size);
    this.emitStatus();
    this.requestRender();
  }

  public applyNotationMove(notation: string): void {
    if (this.mode === 'scrambling' || this.mode === 'solving') return;
    if (this.dragState) return;
    audioEngine.unlock();
    this.markInteracted();

    const max = (this.size - 1) / 2;
    const prime = notation.includes("'");
    const dbl = notation.includes('2');
    const letter = notation[0];

    let axis: Axis = 'y';
    let layer = max;
    let cwSign: 1 | -1 = -1;

    switch (letter) {
      case 'R': axis = 'x'; layer = max; cwSign = -1; break;
      case 'L': axis = 'x'; layer = -max; cwSign = 1; break;
      case 'U': axis = 'y'; layer = max; cwSign = -1; break;
      case 'D': axis = 'y'; layer = -max; cwSign = 1; break;
      case 'F': axis = 'z'; layer = max; cwSign = -1; break;
      case 'B': axis = 'z'; layer = -max; cwSign = 1; break;
      default: return;
    }

    const turns: 1 | -1 | 2 = dbl ? 2 : prime ? (cwSign === 1 ? -1 : 1) : cwSign;
    const move: CubeMove = { axis, layer, turns, label: notation };
    this.animQueue.push({ move, kind: 'queue', duration: 0.17 });
    this.scheduleTick();
  }

  private markInteracted(): void {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.callbacks.onFirstInteract();
    }
  }

  private getCubiesInLayer(axis: Axis, layer: number): CubieEntity[] {
    return this.cubies.filter((c) => Math.abs(c.pos[axis] - layer) < 0.12);
  }

  private beginAnimFromQueue(): void {
    if (this.activeAnim || this.animQueue.length === 0) return;
    const item = this.animQueue.shift()!;
    const slice = this.getCubiesInLayer(item.move.axis, item.move.layer);

    this.pivotGroup.rotation.set(0, 0, 0);
    for (const c of slice) {
      this.pivotGroup.attach(c.group);
    }

    const targetAngle = item.move.turns * (Math.PI / 2);
    if (item.kind !== 'scramble') {
      audioEngine.playTurnStart(0.8);
    }

    this.activeAnim = {
      axis: item.move.axis,
      layer: item.move.layer,
      startAngle: 0,
      targetAngle,
      elapsed: 0,
      duration: item.duration,
      cubies: slice,
      kind: item.kind,
      move: item.move,
    };
  }

  private setPivotAngle(axis: Axis, angle: number): void {
    this.pivotGroup.rotation.set(0, 0, 0);
    this.pivotGroup.rotation[axis] = angle;
  }

  private finalizeSlice(anim: ActiveAnim): void {
    this.setPivotAngle(anim.axis, anim.targetAngle);
    this.pivotGroup.updateMatrixWorld(true);

    // Re-attach back to cubeRoot and snap exact coordinates + orthogonal orientation
    for (const c of anim.cubies) {
      this.cubeRoot.attach(c.group);
      c.pos.set(
        snapLayerCoord(c.group.position.x, this.size),
        snapLayerCoord(c.group.position.y, this.size),
        snapLayerCoord(c.group.position.z, this.size)
      );
      c.group.position.copy(c.pos);
      snapQuaternionToGrid(c.group.quaternion);
      c.group.updateMatrix();
    }

    this.pivotGroup.rotation.set(0, 0, 0);

    if (anim.kind === 'cancel') {
      audioEngine.playCancel();
      this.activeAnim = null;
      this.emitStatus();
      return;
    }

    const isScrambleMove = anim.kind === 'scramble';
    audioEngine.playSnap(isScrambleMove);

    if (anim.move) {
      const label = anim.move.label ?? formatMove(anim.move, this.size);
      this.lastMoveLabel = label;

      if (anim.kind === 'queue' || anim.kind === 'snap') {
        this.moveHistory.push(anim.move);
        this.redoStack = [];
        this.playerMoves += 1;

        // Start timer on first player move when playing a scrambled cube
        if (this.mode === 'playing' && !this.timerStarted) {
          this.timerStarted = true;
          this.timerStartPerf = performance.now();
        }
      } else if (anim.kind === 'scramble') {
        this.moveHistory.push(anim.move);
      }
    }

    const solvedNow = this.checkIsSolved();
    this.activeAnim = null;

    if (isScrambleMove && this.animQueue.length === 0) {
      this.mode = 'playing';
      this.playerMoves = 0;
      this.timerStarted = false;
      this.elapsedMs = 0;
      this.solveStats = null;
      this.emitStatus();
      return;
    }

    if (anim.kind === 'solve' && this.animQueue.length === 0) {
      this.moveHistory = [];
      this.redoStack = [];
      this.playerMoves = 0;
      this.timerStarted = false;
      this.elapsedMs = 0;
      this.mode = 'idle';
      this.solveStats = null;
      audioEngine.playSolved();
      this.emitStatus();
      return;
    }

    if (
      solvedNow &&
      (anim.kind === 'queue' || anim.kind === 'snap' || anim.kind === 'redo')
    ) {
      const finalMs = this.timerStarted
        ? performance.now() - this.timerStartPerf
        : this.elapsedMs;
      const wasPlayingRun = this.mode === 'playing' && this.playerMoves >= 1;

      this.timerStarted = false;
      this.elapsedMs = finalMs;
      this.moveHistory = [];
      this.redoStack = [];

      if (wasPlayingRun) {
        const isNewBest = this.callbacks.onRecordSolve(
          this.size,
          Math.round(finalMs),
          this.playerMoves
        );
        const tps =
          finalMs > 100
            ? Number((this.playerMoves / (finalMs / 1000)).toFixed(2))
            : this.playerMoves;
        this.mode = 'solved';
        this.solveStats = {
          timeMs: Math.round(finalMs),
          moves: this.playerMoves,
          tps,
          isNewBest,
        };
        this.celebrationSpinTime = 2.4;
        this.triggerConfettiBurst();
        audioEngine.playSolved();
      } else {
        this.mode = 'idle';
      }
    }

    this.emitStatus();
  }

  private finishActiveAnimImmediately(): void {
    if (!this.activeAnim) return;
    this.finalizeSlice(this.activeAnim);
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange({
      mode: this.mode,
      size: this.size,
      moves: this.playerMoves,
      elapsedMs: this.elapsedMs,
      canUndo:
        this.moveHistory.length > 0 &&
        this.mode !== 'scrambling' &&
        this.mode !== 'solving',
      canRedo:
        this.redoStack.length > 0 &&
        this.mode !== 'scrambling' &&
        this.mode !== 'solving',
      lastMoveLabel: this.lastMoveLabel,
      isSolved: this.checkIsSolved(),
      solveStats: this.solveStats,
    });
  }

  // --- Pointer / Touch Interaction ---

  private updatePointerNdc(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  }

  private projectToScreen(worldPt: THREE.Vector3, out: THREE.Vector2): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _vecC.copy(worldPt).project(this.camera);
    out.set((_vecC.x * 0.5 + 0.5) * rect.width, (-_vecC.y * 0.5 + 0.5) * rect.height);
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.isDisposed) return;
    audioEngine.unlock();

    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Multi-touch (pinch/two-finger orbit): cancel slice drag & give control to OrbitControls
    if (this.activePointers.size >= 2) {
      if (this.dragState) {
        this.cancelActiveDrag();
      }
      this.controls.enabled = true;
      return;
    }

    if (
      this.mode === 'scrambling' ||
      this.mode === 'solving' ||
      this.activeAnim ||
      this.animQueue.length > 0
    ) {
      return;
    }

    this.updatePointerNdc(e.clientX, e.clientY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.raycastTargets, false);

    if (hits.length === 0) {
      // Double-tap outside cube resets camera smoothly
      const now = performance.now();
      if (now - this.lastBgTapTime < 280) {
        this.resetCamera();
        this.lastBgTapTime = 0;
      } else {
        this.lastBgTapTime = now;
      }
      this.controls.enabled = true;
      return;
    }

    const hit = hits[0];
    const cubieId = hit.object.userData.cubieId as number | undefined;
    const hitCubie = this.cubies.find((c) => c.id === cubieId);
    if (!hitCubie || !hit.face) return;

    // Compute world normal of intersected face and snap to cube's cardinal face axis
    const worldNormal = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld);
    closestCardinal(worldNormal, worldNormal);

    this.controls.enabled = false;
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture quirks
    }

    this.dragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocity: 0,
      hitCubie,
      hitPoint: hit.point.clone(),
      faceNormal: worldNormal,
      locked: false,
      axis: 'y',
      axisSign: 1,
      layer: 0,
      screenDir: new THREE.Vector2(),
      sliceCubies: [],
      angle: 0,
      pxToRad: 0.0115,
    };
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isDisposed) return;
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    const drag = this.dragState;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const totalDx = e.clientX - drag.startX;
    const totalDy = e.clientY - drag.startY;
    const now = performance.now();

    if (!drag.locked) {
      if (Math.hypot(totalDx, totalDy) < 7) return;

      // Determine the two tangent cardinal axes lying in the hit face plane
      const tangents: THREE.Vector3[] = [];
      if (Math.abs(drag.faceNormal.x) < 0.5) tangents.push(_axisX);
      if (Math.abs(drag.faceNormal.y) < 0.5) tangents.push(_axisY);
      if (Math.abs(drag.faceNormal.z) < 0.5) tangents.push(_axisZ);

      const p0 = new THREE.Vector2();
      const p1 = new THREE.Vector2();
      const dragVec = new THREE.Vector2(totalDx, totalDy).normalize();
      this.projectToScreen(drag.hitPoint, p0);

      let bestTangent = tangents[0];
      let bestAbsDot = -1;
      let bestScreenDir = new THREE.Vector2();
      let bestPxPerUnit = 110;

      for (const t of tangents) {
        _vecB.copy(drag.hitPoint).addScaledVector(t, 0.5);
        this.projectToScreen(_vecB, p1);
        const dir = p1.clone().sub(p0);
        const len = dir.length();
        if (len < 0.001) continue;
        const unit = dir.divideScalar(len);
        const absDot = Math.abs(dragVec.dot(unit));
        if (absDot > bestAbsDot) {
          bestAbsDot = absDot;
          bestTangent = t;
          bestScreenDir = unit;
          bestPxPerUnit = len * 2;
        }
      }

      // Rotation axis: faceNormal × moveTangent
      const rotVec = _vecA.crossVectors(drag.faceNormal, bestTangent).normalize();
      const ax: Axis =
        Math.abs(rotVec.x) > 0.5 ? 'x' : Math.abs(rotVec.y) > 0.5 ? 'y' : 'z';
      const sign: 1 | -1 = rotVec[ax] >= 0 ? 1 : -1;

      drag.axis = ax;
      drag.axisSign = sign;
      drag.layer = drag.hitCubie.pos[ax];
      drag.screenDir.copy(bestScreenDir);
      // Scale sensitivity nicely to the projected pixel size of a cube unit
      drag.pxToRad = THREE.MathUtils.clamp(1.25 / Math.max(bestPxPerUnit, 55), 0.008, 0.017);
      drag.sliceCubies = this.getCubiesInLayer(drag.axis, drag.layer);
      drag.locked = true;

      this.pivotGroup.rotation.set(0, 0, 0);
      for (const c of drag.sliceCubies) {
        this.pivotGroup.attach(c.group);
      }

      audioEngine.playTurnStart(1);
      this.markInteracted();
    }

    // Live 1:1 slice rotation following pointer
    const prevAngle = drag.angle;
    const proj = totalDx * drag.screenDir.x + totalDy * drag.screenDir.y;
    drag.angle = THREE.MathUtils.clamp(proj * drag.pxToRad, -Math.PI * 1.12, Math.PI * 1.12);

    const dt = Math.max((now - drag.lastTime) / 1000, 0.004);
    const instantVel = (drag.angle - prevAngle) / dt;
    drag.velocity = THREE.MathUtils.lerp(drag.velocity, instantVel, 0.45);
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    this.setPivotAngle(drag.axis, drag.axisSign * drag.angle);
    this.requestRender();
  };

  private cancelActiveDrag(): void {
    const drag = this.dragState;
    if (!drag) return;
    this.dragState = null;

    if (drag.locked) {
      this.activeAnim = {
        axis: drag.axis,
        layer: drag.layer,
        startAngle: drag.axisSign * drag.angle,
        targetAngle: 0,
        elapsed: 0,
        duration: 0.14,
        cubies: drag.sliceCubies,
        kind: 'cancel',
      };
      this.scheduleTick();
    }
  }

  private onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    const drag = this.dragState;
    if (!drag || drag.pointerId !== e.pointerId) {
      if (this.activePointers.size === 0) this.controls.enabled = true;
      return;
    }

    this.dragState = null;
    this.controls.enabled = true;

    if (!drag.locked) return;

    const currentSigned = drag.axisSign * drag.angle;
    const signedVel = drag.axisSign * drag.velocity;
    const halfPi = Math.PI / 2;

    let quarters = 0;
    if (Math.abs(currentSigned) > Math.PI * 0.72) {
      quarters = currentSigned > 0 ? 2 : -2;
    } else if (Math.abs(currentSigned) > 0.36) {
      quarters = currentSigned > 0 ? 1 : -1;
    } else if (Math.abs(signedVel) > 2.2 && Math.abs(currentSigned) > 0.1) {
      quarters = signedVel > 0 ? 1 : -1;
    }

    if (quarters === 0) {
      this.activeAnim = {
        axis: drag.axis,
        layer: drag.layer,
        startAngle: currentSigned,
        targetAngle: 0,
        elapsed: 0,
        duration: 0.15,
        cubies: drag.sliceCubies,
        kind: 'cancel',
      };
    } else {
      const turns: 1 | -1 | 2 =
        Math.abs(quarters) === 2 ? 2 : quarters > 0 ? 1 : -1;
      const targetAngle = quarters * halfPi;
      const remain = Math.abs(targetAngle - currentSigned);
      const duration = THREE.MathUtils.clamp(remain / 11.5, 0.09, 0.2);

      this.activeAnim = {
        axis: drag.axis,
        layer: drag.layer,
        startAngle: currentSigned,
        targetAngle,
        elapsed: 0,
        duration,
        cubies: drag.sliceCubies,
        kind: 'snap',
        move: {
          axis: drag.axis,
          layer: drag.layer,
          turns,
        },
      };
    }

    this.scheduleTick();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return;
    }
    const key = e.key.toUpperCase();
    if (['U', 'D', 'L', 'R', 'F', 'B'].includes(key)) {
      this.applyNotationMove(e.shiftKey ? `${key}'` : key);
    } else if (key === 'Z' && !e.shiftKey) {
      this.undo();
    } else if (key === 'Z' && e.shiftKey) {
      this.redo();
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.scramble();
    }
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.isLoopActive = false;
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    this.requestRender();
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    dom.addEventListener('webglcontextlost', this.onContextLost);
    dom.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private handleResize(): void {
    if (this.isDisposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.requestRender();
  }

  // --- Frame Scheduling (On-Demand + Software-WebGL Safe Pacing) ---

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.isDisposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private requestRender(): void {
    if (this.isDisposed || this.contextLost) return;
    if (this.isLoopActive) return;

    if (this.softwareBusy) {
      this.renderDirty = true;
      return;
    }

    this.softwareBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.isDisposed || this.contextLost) {
        this.softwareBusy = false;
        return;
      }
      this.renderDirty = false;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      const done = () => {
        this.softwareBusy = false;
        if (this.renderDirty && !this.isLoopActive) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  private scheduleTick(): void {
    if (this.isDisposed || this.contextLost || this.isLoopActive) return;
    this.isLoopActive = true;
    this.lastTickPerf = performance.now();
    this.frameId = requestAnimationFrame(this.tick);
  }

  private tick = (): void => {
    if (this.isDisposed || this.contextLost) {
      this.isLoopActive = false;
      return;
    }

    const now = performance.now();
    const delta = Math.min((now - this.lastTickPerf) / 1000, 0.05);
    this.lastTickPerf = now;

    let keepGoing = false;

    // 1. Live speedcube timer update
    if (this.timerStarted && this.mode === 'playing') {
      this.elapsedMs = now - this.timerStartPerf;
      this.statusEmitAccum += delta;
      if (this.statusEmitAccum >= 0.032) {
        this.statusEmitAccum = 0;
        this.emitStatus();
      }
      keepGoing = true;
    }

    // 2. Smooth camera preset transition
    if (this.cameraPresetTarget) {
      this.camera.position.lerp(
        this.cameraPresetTarget,
        1 - Math.exp(-9.0 * delta)
      );
      if (this.camera.position.distanceTo(this.cameraPresetTarget) < 0.02) {
        this.camera.position.copy(this.cameraPresetTarget);
        this.cameraPresetTarget = null;
      } else {
        keepGoing = true;
      }
    }

    // 3. OrbitControls damping
    const prevCamPos = _vecA.copy(this.camera.position);
    this.controls.update();
    if (prevCamPos.distanceToSquared(this.camera.position) > 0.000002) {
      keepGoing = true;
    }

    // 4. Active slice animation or queued moves
    if (!this.activeAnim && this.animQueue.length > 0 && !this.dragState) {
      this.beginAnimFromQueue();
    }

    if (this.activeAnim) {
      keepGoing = true;
      const anim = this.activeAnim;
      anim.elapsed += delta;
      const rawT = Math.min(anim.elapsed / Math.max(anim.duration, 0.001), 1);

      const eased =
        anim.kind === 'scramble' || anim.kind === 'solve'
          ? easeOutCubic(rawT)
          : easeMagnetic(rawT);

      const angle = THREE.MathUtils.lerp(anim.startAngle, anim.targetAngle, eased);
      this.setPivotAngle(anim.axis, angle);

      if (rawT >= 1) {
        this.finalizeSlice(anim);
        if (this.animQueue.length > 0) {
          this.beginAnimFromQueue();
        }
      }
    }

    // 5. Solved celebratory spin & 3D confetti burst
    if (this.celebrationSpinTime > 0) {
      keepGoing = true;
      this.celebrationSpinTime = Math.max(0, this.celebrationSpinTime - delta);
      const ease = Math.sin(Math.min(this.celebrationSpinTime / 2.4, 1) * Math.PI * 0.5);
      this.cubeRoot.rotation.y += delta * 2.4 * ease;
      if (this.celebrationSpinTime <= 0.001) {
        this.cubeRoot.rotation.y = 0;
      }
    }

    if (this.confettiTime > 0 && this.confettiMesh) {
      keepGoing = true;
      this.confettiTime = Math.max(0, this.confettiTime - delta);
      const fade = Math.min(this.confettiTime / 0.8, 1);

      for (let i = 0; i < this.confettiPieces.length; i++) {
        const p = this.confettiPieces[i];
        p.vel.y -= 9.5 * delta; // Gravity
        p.pos.addScaledVector(p.vel, delta);
        p.rot.x += p.rotVel.x * delta;
        p.rot.y += p.rotVel.y * delta;
        p.rot.z += p.rotVel.z * delta;

        _quatA.setFromEuler(p.rot);
        _vecB.setScalar(p.scale * fade);
        _matA.compose(p.pos, _quatA, _vecB);
        this.confettiMesh.setMatrixAt(i, _matA);
      }
      this.confettiMesh.instanceMatrix.needsUpdate = true;
      if (this.confettiTime <= 0.001) {
        this.confettiMesh.visible = false;
      }
    }

    this.renderer.render(this.scene, this.camera);

    if (keepGoing || this.dragState) {
      if (this.isSoftwareGl) {
        this.afterDraw(this.tick);
      } else {
        this.frameId = requestAnimationFrame(this.tick);
      }
    } else {
      this.isLoopActive = false;
    }
  };

  public dispose(): void {
    this.isDisposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    dom.removeEventListener('webglcontextlost', this.onContextLost);
    dom.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.controls.dispose();
    this.bundle.dispose();
    this.floorGlowTex?.dispose();
    if (this.confettiMesh) {
      this.confettiMesh.geometry.dispose();
      (this.confettiMesh.material as THREE.Material).dispose();
    }
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
