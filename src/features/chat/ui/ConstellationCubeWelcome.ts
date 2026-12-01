import { getObsidianTheme, observeObsidianTheme } from './obsidianTheme';
import type { WelcomeAnimation } from './welcomeAnimation';

interface OrbitConfig {
  radius: number;
  opacityNight: number;
  opacityDay: number;
  tiltX: number;
  tiltY: number;
  speed: number;
}

interface CubeBlock {
  coord: [number, number, number];
  pos: [number, number, number];
  quat: Float32Array;
  dots: Float32Array;
  star: Float32Array | null;
}

interface TwistRequest {
  axis: 0 | 1 | 2;
  layer: -1 | 0 | 1;
  dir: 1 | -1;
  duration: number;
}

interface ActiveTwist extends TwistRequest {
  startedAt: number;
}

interface CubeSprites {
  dotNight: HTMLCanvasElement;
  starNight: HTMLCanvasElement;
  starDay: HTMLCanvasElement;
  centerGlow: HTMLCanvasElement;
}

const CAMERA_Z = 8.8;
const HALF_TAN_FOV = Math.tan((40 * Math.PI) / 360);
const DEPTH_NEAR = 6.1;
const DEPTH_FAR = 13.2;
const TARGET_FPS = 30;
const MIN_FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const ALPHA_BUCKET_COUNT = 8;

const ORBIT_CONFIGS: readonly OrbitConfig[] = [
  { radius: 3.55, opacityNight: 0.1, opacityDay: 0.07, tiltX: 1.18, tiltY: 0.12, speed: 0.000045 },
  { radius: 4.0, opacityNight: 0.055, opacityDay: 0.0385, tiltX: 0.9, tiltY: 1.15, speed: -0.000032 },
];

/**
 * 2D-Canvas constellation Rubik's cube welcome graphic.
 * Reproduces the Three.js dot-matrix cube, corner stars, tilted orbits,
 * periodic 90-degree layer twists, and drag inertia without a WebGL context.
 */
export class ConstellationCubeWelcome implements WelcomeAnimation {
  private wrapper: HTMLElement;
  private canvas: HTMLCanvasElement;
  private readonly ownerDocument: Document;
  private readonly ownerWindow: Window;
  private readonly ctx: CanvasRenderingContext2D | null;

  private readonly sprites: CubeSprites;
  private readonly orbitPts: Float32Array;
  private readonly edgePairs: [number, number, number, number, number, number][];
  private readonly blocks: CubeBlock[];

  // Reusable scratch buffers to keep steady-state frames allocation-free.
  private readonly cubeQuat: Float32Array;
  private readonly tmpQuatA = new Float32Array(4);
  private readonly tmpQuatB = new Float32Array(4);
  private readonly tmpMat = new Float32Array(9);
  private readonly tmpCubeMat = new Float32Array(9);
  private readonly buckets: number[][] = Array.from({ length: ALPHA_BUCKET_COUNT }, () => []);

  private width = 0;
  private height = 0;
  private isLightMode = false;

  private isDragging = false;
  private lastX = 0;
  private lastY = 0;
  private velocityX = 0;
  private velocityY = 0;

  private queue: TwistRequest[] = [];
  private activeTwist: ActiveTwist | null = null;
  private lastDemoTime = 0;
  private lastRenderTime = 0;

  private animFrameId: number | null = null;
  private cleanupEvents: (() => void)[] = [];
  private isDestroyed = false;
  private isPaused = false;

  constructor(parentEl: HTMLElement) {
    this.wrapper = parentEl.createDiv({ cls: 'claudian-plus-welcome-cube-wrapper' });
    this.ownerDocument = this.wrapper.ownerDocument;
    this.ownerWindow = this.ownerDocument.defaultView ?? window;
    this.canvas = this.wrapper.createEl('canvas', { cls: 'claudian-plus-welcome-cube-canvas' });
    this.ctx = this.canvas.getContext('2d', { alpha: true });

    this.isLightMode = getObsidianTheme(this.ownerDocument) === 'light';
    this.cubeQuat = this.quatFromEulerXYZ(-0.46, 0.35, 0.14);

    this.sprites = this.buildSprites();
    this.orbitPts = this.buildOrbitUnitCircle(96);
    this.edgePairs = this.buildOuterEdgeVertices();
    this.blocks = this.buildBlocks();

    this.cleanupEvents.push(observeObsidianTheme(this.ownerDocument, (theme) => {
      this.applyTheme(theme === 'light');
    }));
    this.setupEvents();
    this.onResize();
    this.syncAnimationState();
  }

  private buildSprites(): CubeSprites {
    const makeRadial = (size: number, stops: [number, string][]): HTMLCanvasElement => {
      // Clone the mounted canvas so offscreen sprites belong to the same document
      // (including Obsidian pop-out windows) without adding DOM nodes.
      const c = this.canvas.cloneNode(false) as HTMLCanvasElement;
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      if (g) {
        const r = size / 2;
        const grad = g.createRadialGradient(r, r, 0, r, r, r);
        for (const [pos, col] of stops) {
          grad.addColorStop(pos, col);
        }
        g.fillStyle = grad;
        g.fillRect(0, 0, size, size);
      }
      return c;
    };

    return {
      dotNight: makeRadial(16, [
        [0, 'rgba(247,249,255,1)'],
        [0.24, 'rgba(247,249,255,1)'],
        [0.48, 'rgba(220,232,255,0.58)'],
        [1, 'rgba(255,255,255,0)'],
      ]),
      starNight: makeRadial(32, [
        [0, 'rgba(255,255,255,1)'],
        [0.24, 'rgba(201,220,255,1)'],
        [0.48, 'rgba(180,206,255,0.55)'],
        [1, 'rgba(201,220,255,0)'],
      ]),
      starDay: makeRadial(16, [
        [0, 'rgba(39,55,95,1)'],
        [0.52, 'rgba(39,55,95,1)'],
        [0.76, 'rgba(39,55,95,0.3)'],
        [1, 'rgba(39,55,95,0)'],
      ]),
      centerGlow: makeRadial(128, [
        [0, 'rgba(151,184,255,0.22)'],
        [0.32, 'rgba(114,148,245,0.09)'],
        [1, 'rgba(80,110,210,0)'],
      ]),
    };
  }

  private buildOrbitUnitCircle(segments: number): Float32Array {
    const arr = new Float32Array((segments + 1) * 2);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      arr[i * 2] = Math.cos(a);
      arr[i * 2 + 1] = Math.sin(a);
    }
    return arr;
  }

  private buildOuterEdgeVertices(): [number, number, number, number, number, number][] {
    const c = 1.6;
    const pts: [number, number, number, number, number, number][] = [];
    for (const a of [-c, c]) {
      for (const b of [-c, c]) {
        pts.push([a, b, -c, a, b, c]);
        pts.push([a, -c, b, a, c, b]);
        pts.push([-c, a, b, c, a, b]);
      }
    }
    return pts;
  }

  private buildBlocks(): CubeBlock[] {
    const gap = 1.1;
    const half = 0.5;
    const grid = 6;
    const offsets: number[] = [];
    for (let i = 0; i < grid; i++) {
      offsets.push((i / (grid - 1) - 0.5) * 0.6);
    }

    const blocks: CubeBlock[] = [];
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          if (x === 0 && y === 0 && z === 0) continue;

          const faces: [number, number, number][] = [];
          if (x === 1) faces.push([1, 0, 0]);
          if (x === -1) faces.push([-1, 0, 0]);
          if (y === 1) faces.push([0, 1, 0]);
          if (y === -1) faces.push([0, -1, 0]);
          if (z === 1) faces.push([0, 0, 1]);
          if (z === -1) faces.push([0, 0, -1]);

          const coords: number[] = [];
          for (const [dx, dy, dz] of faces) {
            for (const u of offsets) {
              for (const v of offsets) {
                if (dx !== 0) coords.push(dx * half, u, v);
                else if (dy !== 0) coords.push(u, dy * half, v);
                else coords.push(u, v, dz * half);
              }
            }
          }

          const hasStar = x !== 0 && y !== 0 && z !== 0;
          blocks.push({
            coord: [x, y, z],
            pos: [x * gap, y * gap, z * gap],
            quat: new Float32Array([0, 0, 0, 1]),
            dots: new Float32Array(coords),
            star: hasStar ? new Float32Array([x * half, y * half, z * half]) : null,
          });
        }
      }
    }
    return blocks;
  }

  private quatFromEulerXYZ(x: number, y: number, z: number): Float32Array {
    const cx = Math.cos(x * 0.5);
    const sx = Math.sin(x * 0.5);
    const cy = Math.cos(y * 0.5);
    const sy = Math.sin(y * 0.5);
    const cz = Math.cos(z * 0.5);
    const sz = Math.sin(z * 0.5);
    return new Float32Array([
      sx * cy * cz + cx * sy * sz,
      cx * sy * cz - sx * cy * sz,
      cx * cy * sz + sx * sy * cz,
      cx * cy * cz - sx * sy * sz,
    ]);
  }

  private setQuatAxisAngle(out: Float32Array, axis: 0 | 1 | 2, angle: number): void {
    const half = angle * 0.5;
    const s = Math.sin(half);
    out[0] = axis === 0 ? s : 0;
    out[1] = axis === 1 ? s : 0;
    out[2] = axis === 2 ? s : 0;
    out[3] = Math.cos(half);
  }

  private mulQuat(out: Float32Array, a: Float32Array, b: Float32Array): void {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3];
    const bx = b[0], by = b[1], bz = b[2], bw = b[3];
    out[0] = ax * bw + aw * bx + ay * bz - az * by;
    out[1] = ay * bw + aw * by + az * bx - ax * bz;
    out[2] = az * bw + aw * bz + ax * by - ay * bx;
    out[3] = aw * bw - ax * bx - ay * by - az * bz;
  }

  private quatToMat3(out: Float32Array, q: Float32Array): void {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    out[0] = 1 - (yy + zz);
    out[1] = xy - wz;
    out[2] = xz + wy;
    out[3] = xy + wz;
    out[4] = 1 - (xx + zz);
    out[5] = yz - wx;
    out[6] = xz - wy;
    out[7] = yz + wx;
    out[8] = 1 - (xx + yy);
  }

  private rotateVecByQuat(v: [number, number, number], q: Float32Array): [number, number, number] {
    const x = v[0], y = v[1], z = v[2];
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
    const ix = qw * x + qy * z - qz * y;
    const iy = qw * y + qz * x - qx * z;
    const iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    return [
      ix * qw + iw * -qx + iy * -qz - iz * -qy,
      iy * qw + iw * -qy + iz * -qx - ix * -qz,
      iz * qw + iw * -qz + ix * -qy - iy * -qx,
    ];
  }

  private easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  private depthAlpha(vz: number, minAlpha: number): number {
    const t = Math.max(0, Math.min(1, (vz - DEPTH_NEAR) / (DEPTH_FAR - DEPTH_NEAR)));
    const smooth = t * t * (3 - 2 * t);
    return minAlpha + (1 - minAlpha) * (1 - smooth);
  }

  private enqueueRandomTwist(duration = 470): void {
    const axis = Math.floor(Math.random() * 3) as 0 | 1 | 2;
    const layer = (Math.floor(Math.random() * 3) - 1) as -1 | 0 | 1;
    const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    this.queue.push({ axis, layer, dir, duration });
  }

  private startTwist(twist: TwistRequest, now: number): void {
    this.activeTwist = { ...twist, startedAt: now };
  }

  private finishTwist(): void {
    if (!this.activeTwist) return;
    const { axis, dir, layer } = this.activeTwist;
    this.setQuatAxisAngle(this.tmpQuatA, axis, (dir * Math.PI) / 2);

    for (const block of this.blocks) {
      if (Math.round(block.coord[axis]) !== layer) continue;

      this.mulQuat(this.tmpQuatB, this.tmpQuatA, block.quat);
      block.quat.set(this.tmpQuatB);

      const [cx, cy, cz] = block.coord;
      let nx = cx, ny = cy, nz = cz;
      if (axis === 0) {
        ny = dir > 0 ? -cz : cz;
        nz = dir > 0 ? cy : -cy;
      } else if (axis === 1) {
        nx = dir > 0 ? cz : -cz;
        nz = dir > 0 ? -cx : cx;
      } else {
        nx = dir > 0 ? -cy : cy;
        ny = dir > 0 ? cx : -cx;
      }
      block.coord[0] = nx;
      block.coord[1] = ny;
      block.coord[2] = nz;
      block.pos[0] = nx * 1.1;
      block.pos[1] = ny * 1.1;
      block.pos[2] = nz * 1.1;
    }

    this.activeTwist = null;
  }

  private applyTheme(isLightMode: boolean): void {
    if (this.isDestroyed || this.isLightMode === isLightMode) return;
    this.isLightMode = isLightMode;

    if (this.isPaused && this.hasVisibleSurface()) {
      this.render(this.ownerWindow.performance.now());
    }
  }

  private setupEvents(): void {
    const onPointerDown = (event: PointerEvent) => {
      this.isDragging = true;
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      this.velocityX = 0;
      this.velocityY = 0;
      this.canvas.setPointerCapture?.(event.pointerId);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!this.isDragging) return;
      const dx = event.clientX - this.lastX;
      const dy = event.clientY - this.lastY;
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      this.velocityX = dx * 0.0055;
      this.velocityY = dy * 0.0055;

      const dq = this.quatFromEulerXYZ(dy * 0.0055, dx * 0.0055, 0);
      this.mulQuat(this.tmpQuatB, dq, this.cubeQuat);
      this.cubeQuat.set(this.tmpQuatB);
    };

    const stopDragging = (event?: PointerEvent) => {
      this.isDragging = false;
      if (event?.pointerId !== undefined && this.canvas.hasPointerCapture?.(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    };

    this.canvas.addEventListener('pointerdown', onPointerDown);
    this.canvas.addEventListener('pointermove', onPointerMove);
    this.canvas.addEventListener('pointerup', stopDragging);
    this.canvas.addEventListener('pointercancel', stopDragging);

    const ResizeObserverCtor = (this.ownerWindow as Window & {
      ResizeObserver?: typeof ResizeObserver;
    }).ResizeObserver;
    const resizeObserver = ResizeObserverCtor ? new ResizeObserverCtor(() => this.onResize()) : null;
    resizeObserver?.observe(this.wrapper);

    const onVisibilityChange = () => this.syncAnimationState();
    this.ownerDocument.addEventListener('visibilitychange', onVisibilityChange);

    this.cleanupEvents.push(() => {
      this.canvas.removeEventListener('pointerdown', onPointerDown);
      this.canvas.removeEventListener('pointermove', onPointerMove);
      this.canvas.removeEventListener('pointerup', stopDragging);
      this.canvas.removeEventListener('pointercancel', stopDragging);
      resizeObserver?.disconnect();
      this.ownerDocument.removeEventListener('visibilitychange', onVisibilityChange);
    });
  }

  private hasVisibleSurface(): boolean {
    return !this.ownerDocument.hidden
      && this.wrapper.clientWidth > 0
      && this.wrapper.clientHeight > 0;
  }

  private stopAnimationFrame(): void {
    if (this.animFrameId !== null) {
      this.ownerWindow.cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  private syncAnimationState(): void {
    if (this.isDestroyed || this.isPaused || !this.hasVisibleSurface()) {
      this.stopAnimationFrame();
      return;
    }
    if (this.animFrameId === null) {
      this.animate(this.ownerWindow.performance.now());
    }
  }

  private onResize(): void {
    const width = this.wrapper.clientWidth;
    const height = this.wrapper.clientHeight;
    if (width <= 0 || height <= 0) {
      this.width = 0;
      this.height = 0;
      this.syncAnimationState();
      return;
    }

    const dpr = Math.min(this.ownerWindow.devicePixelRatio || 1, 2);
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx?.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    this.syncAnimationState();
  }

  private animate(now: number): void {
    if (this.isDestroyed || this.isPaused || !this.hasVisibleSurface()) {
      this.animFrameId = null;
      return;
    }
    this.animFrameId = this.ownerWindow.requestAnimationFrame((t) => this.animate(t));

    const isFirstFrame = this.lastRenderTime === 0;
    if (!isFirstFrame && now - this.lastRenderTime < MIN_FRAME_INTERVAL_MS - 1) {
      return;
    }

    const dtScale = isFirstFrame
      ? 1
      : Math.min(2.5, (now - this.lastRenderTime) / 16.667);
    this.lastRenderTime = now;

    this.update(now, dtScale);
    this.render(now);
  }

  private update(now: number, dtScale: number): void {
    if (!this.activeTwist && this.queue.length) {
      this.startTwist(this.queue.shift()!, now);
    }

    if (this.activeTwist) {
      const progress = Math.min(1, (now - this.activeTwist.startedAt) / this.activeTwist.duration);
      if (progress >= 1) {
        this.finishTwist();
      }
    }

    if (!this.activeTwist && this.queue.length < 2 && now - this.lastDemoTime > 2800) {
      this.lastDemoTime = now;
      this.enqueueRandomTwist(470);
    }

    if (!this.isDragging) {
      const rotY = (0.0022 + this.velocityX * 0.018) * dtScale;
      const rotX = this.velocityY * 0.018 * dtScale;
      const dq = this.quatFromEulerXYZ(rotX, rotY, 0);
      this.mulQuat(this.tmpQuatB, dq, this.cubeQuat);
      this.cubeQuat.set(this.tmpQuatB);
      const damp = Math.pow(0.94, dtScale);
      this.velocityX *= damp;
      this.velocityY *= damp;
    }
  }

  private render(now: number): void {
    const ctx = this.ctx;
    if (!ctx || this.width <= 0 || this.height <= 0) return;

    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const fovK = cy / HALF_TAN_FOV;
    // Matches Three.js PointsMaterial sizeAttenuation (scale = height * 0.5).
    const pointScaleK = h * 0.5;
    const isLight = this.isLightMode;

    ctx.clearRect(0, 0, w, h);

    // 1. Center radial glow (Night mode only)
    if (!isLight) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1;
      const glowPx = (7.5 / CAMERA_Z) * fovK;
      ctx.drawImage(this.sprites.centerGlow, cx - glowPx * 0.5, cy - glowPx * 0.5, glowPx, glowPx);
    }

    // 2. Tilted orbital rings
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = 1;
    for (const orbit of ORBIT_CONFIGS) {
      const rz = now * orbit.speed;
      const oq = this.quatFromEulerXYZ(orbit.tiltX, orbit.tiltY, rz);
      this.quatToMat3(this.tmpMat, oq);
      const m = this.tmpMat;
      const r = orbit.radius;

      ctx.strokeStyle = isLight ? '#526281' : '#6c86ce';
      ctx.globalAlpha = isLight ? orbit.opacityDay : orbit.opacityNight;
      ctx.beginPath();
      const pts = this.orbitPts;
      for (let i = 0; i < pts.length; i += 2) {
        const lx = pts[i] * r;
        const ly = pts[i + 1] * r;
        const wx = m[0] * lx + m[1] * ly;
        const wy = m[3] * lx + m[4] * ly;
        const wz = m[6] * lx + m[7] * ly;
        const vz = CAMERA_Z - wz;
        const s = fovK / vz;
        const sx = cx + wx * s;
        const sy = cy - wy * s;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }

    this.quatToMat3(this.tmpCubeMat, this.cubeQuat);
    const cm = this.tmpCubeMat;

    // 3. Outer cube edges
    ctx.strokeStyle = isLight ? '#33456f' : '#9eb8ff';
    ctx.globalAlpha = isLight ? 0.17 : 0.27;
    ctx.beginPath();
    for (const [x1, y1, z1, x2, y2, z2] of this.edgePairs) {
      const vz1 = CAMERA_Z - (cm[6] * x1 + cm[7] * y1 + cm[8] * z1);
      const s1 = fovK / vz1;
      const sx1 = cx + (cm[0] * x1 + cm[1] * y1 + cm[2] * z1) * s1;
      const sy1 = cy - (cm[3] * x1 + cm[4] * y1 + cm[5] * z1) * s1;

      const vz2 = CAMERA_Z - (cm[6] * x2 + cm[7] * y2 + cm[8] * z2);
      const s2 = fovK / vz2;
      const sx2 = cx + (cm[0] * x2 + cm[1] * y2 + cm[2] * z2) * s2;
      const sy2 = cy - (cm[3] * x2 + cm[4] * y2 + cm[5] * z2) * s2;
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
    }
    ctx.stroke();

    // Active layer twist quaternion
    let twistAxis: 0 | 1 | 2 | -1 = -1;
    let twistLayer = 0;
    let twistQ: Float32Array | null = null;
    if (this.activeTwist) {
      twistAxis = this.activeTwist.axis;
      twistLayer = this.activeTwist.layer;
      const p = Math.min(1, (now - this.activeTwist.startedAt) / this.activeTwist.duration);
      const angle = this.activeTwist.dir * (Math.PI / 2) * this.easeInOutCubic(p);
      this.setQuatAxisAngle(this.tmpQuatA, twistAxis, angle);
      twistQ = this.tmpQuatA;
    }

    // 4. Dot-matrix blocks & 8 corner stars
    const dotSize = isLight ? 0.052 : 0.061;
    const starSize = isLight ? 0.15 : 0.21;
    const dotMinAlpha = isLight ? 0.1 : 0.16;
    const starMinAlpha = isLight ? 0.2 : 0.28;
    const starDraws: [number, number, number, number][] = [];

    for (let b = 0; b < ALPHA_BUCKET_COUNT; b++) {
      this.buckets[b].length = 0;
    }

    for (const block of this.blocks) {
      const isTwisting = twistQ !== null && twistAxis !== -1 && Math.round(block.coord[twistAxis]) === twistLayer;

      let bx = block.pos[0], by = block.pos[1], bz = block.pos[2];
      if (isTwisting && twistQ) {
        const rp = this.rotateVecByQuat(block.pos, twistQ);
        bx = rp[0];
        by = rp[1];
        bz = rp[2];
        this.mulQuat(this.tmpQuatB, twistQ, block.quat);
        this.mulQuat(this.tmpQuatB, this.cubeQuat, this.tmpQuatB);
      } else {
        this.mulQuat(this.tmpQuatB, this.cubeQuat, block.quat);
      }

      const wbx = cm[0] * bx + cm[1] * by + cm[2] * bz;
      const wby = cm[3] * bx + cm[4] * by + cm[5] * bz;
      const wbz = cm[6] * bx + cm[7] * by + cm[8] * bz;

      this.quatToMat3(this.tmpMat, this.tmpQuatB);
      const bm = this.tmpMat;
      const dots = block.dots;

      for (let i = 0; i < dots.length; i += 3) {
        const lx = dots[i], ly = dots[i + 1], lz = dots[i + 2];
        const wx = wbx + bm[0] * lx + bm[1] * ly + bm[2] * lz;
        const wy = wby + bm[3] * lx + bm[4] * ly + bm[5] * lz;
        const wz = wbz + bm[6] * lx + bm[7] * ly + bm[8] * lz;
        const vz = CAMERA_Z - wz;
        if (vz <= 0.5) continue;

        const s = fovK / vz;
        const alpha = this.depthAlpha(vz, dotMinAlpha);
        const bucketIdx = Math.min(ALPHA_BUCKET_COUNT - 1, Math.floor(alpha * ALPHA_BUCKET_COUNT));
        const px = isLight
          ? Math.max(0.85, ((dotSize * pointScaleK) / vz) * 1.45)
          : Math.max(1.5, ((dotSize * pointScaleK) / vz) * 2.5);
        this.buckets[bucketIdx].push(cx + wx * s, cy - wy * s, px);
      }

      if (block.star) {
        const lx = block.star[0], ly = block.star[1], lz = block.star[2];
        const wx = wbx + bm[0] * lx + bm[1] * ly + bm[2] * lz;
        const wy = wby + bm[3] * lx + bm[4] * ly + bm[5] * lz;
        const wz = wbz + bm[6] * lx + bm[7] * ly + bm[8] * lz;
        const vz = CAMERA_Z - wz;
        if (vz > 0.5) {
          const s = fovK / vz;
          const px = isLight
            ? Math.max(2.2, ((starSize * pointScaleK) / vz) * 1.5)
            : Math.max(4.8, ((starSize * pointScaleK) / vz) * 2.4);
          starDraws.push([
            cx + wx * s - px * 0.5,
            cy - wy * s - px * 0.5,
            px,
            this.depthAlpha(vz, starMinAlpha),
          ]);
        }
      }
    }

    if (isLight) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#242833';
      for (let b = 0; b < ALPHA_BUCKET_COUNT; b++) {
        const arr = this.buckets[b];
        if (arr.length === 0) continue;
        ctx.globalAlpha = (b + 0.5) / ALPHA_BUCKET_COUNT;
        for (let i = 0; i < arr.length; i += 3) {
          const px = arr[i + 2];
          ctx.fillRect(arr[i] - px * 0.5, arr[i + 1] - px * 0.5, px, px);
        }
      }
      for (const [sx, sy, px, alpha] of starDraws) {
        ctx.globalAlpha = alpha;
        ctx.drawImage(this.sprites.starDay, sx, sy, px, px);
      }
    } else {
      ctx.globalCompositeOperation = 'lighter';
      for (let b = 0; b < ALPHA_BUCKET_COUNT; b++) {
        const arr = this.buckets[b];
        if (arr.length === 0) continue;
        ctx.globalAlpha = (b + 0.5) / ALPHA_BUCKET_COUNT;
        for (let i = 0; i < arr.length; i += 3) {
          const px = arr[i + 2];
          ctx.drawImage(this.sprites.dotNight, arr[i] - px * 0.5, arr[i + 1] - px * 0.5, px, px);
        }
      }
      for (const [sx, sy, px, alpha] of starDraws) {
        ctx.globalAlpha = alpha;
        ctx.drawImage(this.sprites.starNight, sx, sy, px, px);
      }
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Stops animation frames while preserving the last rendered frame for revisit. */
  pause(): void {
    if (this.isDestroyed || this.isPaused) return;
    this.isPaused = true;
    this.stopAnimationFrame();
  }

  resume(): void {
    if (this.isDestroyed || !this.isPaused) return;
    this.isPaused = false;
    this.syncAnimationState();
  }

  destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    this.stopAnimationFrame();
    for (const cleanup of this.cleanupEvents) {
      cleanup();
    }
    this.cleanupEvents = [];
    this.wrapper.remove();
  }
}
