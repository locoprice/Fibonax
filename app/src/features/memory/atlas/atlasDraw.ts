import { atlasScene, type MeshEdge, type Pt, type RegionKey } from '@/features/memory/atlas/atlasGeometry';
import {
  INTRO_SECONDS,
  OPEN,
  SETTLED,
  introFrame,
  planetIntro,
  type PlanetIntro,
} from '@/features/memory/atlas/atlasIntro';
import {
  FAR,
  QUARTERS,
  SPIRAL,
  SUN,
  layoutOrbits,
  placeOrbits,
  spiralPoint,
  type AtlasBrainInput,
  type Moon,
  type OrbitLayout,
  type Planet,
} from '@/features/memory/atlas/atlasOrbits';

// Draws the Brain Atlas on a canvas and keeps it moving: the glass head, the
// neural mesh, the golden spiral, the Brains on their orbits and their items
// as moons. It opens with the sequence in atlasIntro.ts, and pointing at
// something lights it and what it is linked to while the rest fades back, as
// a graph of notes does. The screen around it (panel, buttons, tooltip) is
// BrainAtlas.tsx.
//
// Every colour comes from the atlas tokens in index.css, read once through
// `readAtlasPalette`. Nothing here names a colour.

/** What a pointer can land on, named by id so it survives a redraw of the orbits. */
export type AtlasTarget =
  | { type: 'hub' }
  | { type: 'brain'; id: string }
  | { type: 'item'; brainId: string; index: number };

export interface AtlasHit {
  target: AtlasTarget;
  /** Where the thing is, in pixels from the canvas corner: the tooltip sits there. */
  x: number;
  y: number;
}

/** The atlas tokens, each as "r, g, b". */
export interface AtlasPalette {
  ground: string;
  glow: string;
  spark: string;
  mesh: string;
  fibre: string;
  gold: string;
  goldLight: string;
  muted: string;
}

export function readAtlasPalette(element: Element): AtlasPalette {
  const style = getComputedStyle(element);
  const read = (name: string): string => style.getPropertyValue(name).trim();
  return {
    ground: read('--atlas-ground'),
    glow: read('--atlas-glow'),
    spark: read('--atlas-spark'),
    mesh: read('--atlas-mesh'),
    fibre: read('--atlas-fibre'),
    gold: read('--atlas-gold'),
    goldLight: read('--atlas-gold-light'),
    muted: read('--atlas-muted'),
  };
}

export interface AtlasRenderer {
  /** Puts these Brains into orbit. The clock keeps running, so nothing jumps back to its start. */
  setBrains: (inputs: readonly AtlasBrainInput[]) => void;
  setSelected: (target: AtlasTarget | null) => void;
  setHover: (target: AtlasTarget | null) => void;
  setRunning: (on: boolean) => void;
  hitTest: (clientX: number, clientY: number) => AtlasHit | null;
  destroy: () => void;
}

type Pivot =
  | { kind: 'hub' }
  | { kind: 'brain'; planet: Planet }
  | { kind: 'item'; planet: Planet; moon: Moon };

interface Spot {
  x: number;
  y: number;
}

interface Pulse {
  from: Spot;
  to: Spot;
  t: number;
  speed: number;
}

interface Walker {
  edge: MeshEdge;
  from: number;
  to: number;
  t: number;
  speed: number;
  hops: number;
}

/** What the drawing remembers about a Brain between frames. */
interface PlanetView {
  glow: number;
  // The four below ease towards their targets, so a highlight fades in and out instead of jumping.
  /** 1 lit, 0 faded back while something else is in play. */
  lit: number;
  /** 1 while this Brain is the one in play. */
  focus: number;
  /** 1 while its line to the hub shows. */
  link: number;
  /** 1 while its items are lit. */
  moonsLit: number;
  /** Which side of the planet its label sits on. */
  slot: number;
  lx: number | null;
  ly: number | null;
  /** 0 to 1: a label with no free side fades out and comes back when there is room. */
  show: number;
}

type Box = [number, number, number, number];

/** The frame closes in on the brain, with the skull and the ears around it. */
const VIEW = { x: 230, y: 128, w: 540, h: 572 };
const HUB_RADIUS = 9;
/** Brightness of the mesh by depth band: dimmer where the surface curves away. */
const BAND = [0.42, 0.62, 0.82, 1];
const GLOW_REACH = 76;
/** Batched luminance levels for smooth cortex luminescence under moving Brains. */
const GLOW_STEPS = 6;
/** More Brains than this and a label is the name alone: the panel beside the picture has the counts. */
const ROOMY = 8;
/** How quickly a highlight fades in or out, per second. */
const FADE_RATE = 10;
/** How far the ring of light travels from the hub as the atlas opens. */
const RING_REACH = 560;
/** The soft edge of the wave of light running through the brain. */
const WAVE_EDGE = 80;
/** Cap on ambient synaptic walkers so the cortex feels alive without visual noise. */
const MAX_WALKERS = 6;
/** Seconds between calm ambient telemetry pulses from hub to Brain. */
const PULSE_INTERVAL = 2.2;
/** Seconds per subtle holographic scan sweep across the cortex. */
const SCAN_PERIOD = 9.5;

const rgba = (rgb: string, alpha: number): string => `rgba(${rgb},${alpha})`;
const mix = (from: number, to: number, amount: number): number => from + (to - from) * amount;
const easeInOutQuad = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const plural = (count: number): string => `${count} ${count === 1 ? 'item' : 'items'}`;
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const overlaps = (x0: number, y0: number, x1: number, y1: number, box: Box): boolean =>
  x0 < box[2] && x1 > box[0] && y0 < box[3] && y1 > box[1];

export interface AtlasOptions {
  /** Play the opening. Off for anyone who asked for less motion. */
  intro: boolean;
}

/** Null when the browser cannot draw on a canvas. */
export function createAtlasRenderer(
  canvas: HTMLCanvasElement,
  palette: AtlasPalette,
  fontFamily: string,
  options: AtlasOptions,
): AtlasRenderer | null {
  const main = canvas.getContext('2d');
  const layer = document.createElement('canvas');
  const layerCtx = layer.getContext('2d');
  if (!main || !layerCtx) return null;

  const scene = atlasScene();
  const { meshPts, meshEdges } = scene;
  const { ground, glow, spark, mesh, fibre, gold, goldLight, muted } = palette;
  const hub: Spot = { x: SUN[0], y: SUN[1] };
  /** The farthest the brain reaches from the hub: the wave of light has crossed it all by then. */
  const brainReach = Math.max(...meshPts.map((p) => Math.hypot(p.x - hub.x, p.y - hub.y))) + 20;

  let layout: OrbitLayout = layoutOrbits([]);
  let views: PlanetView[] = [];
  let hoverTarget: AtlasTarget | null = null;
  let selectedTarget: AtlasTarget | null = null;
  let hover: Pivot | null = null;
  let selected: Pivot | null = null;
  let running = true;
  let time = 0;
  let orbitTime = 0;
  /** Seconds into the opening; it holds still while paused, like everything else. */
  let introTime = options.intro ? 0 : INTRO_SECONDS;
  /** 1 while something is in play, eased like the highlights. */
  let focusLevel = 0;
  /** 1 while the hub is in play: every orbit and every link lights. */
  let hubLevel = 0;
  /** 1 while an item is in play: the hub fades back. */
  let itemLevel = 0;
  /** 1 at rest; closer than that during the opening, centred on the hub. */
  let camera = 1;
  const pulses: Pulse[] = [];
  const walkers: Walker[] = [];
  const glowLevel = new Uint8Array(meshPts.length);

  let ctx: CanvasRenderingContext2D = main;
  let dpr = 1;
  let width = 0;
  let height = 0;
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let sizeK = 1;

  /** Screen pixels expressed in logical units. */
  const px = (value: number): number => value / scale;
  /** Planet and moon sizes: larger on a small stage, smaller when the orbits are many. */
  const unit = (value: number): number => value * sizeK * layout.fit;

  function resize(): void {
    const box = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = box.width;
    height = box.height;
    canvas.width = layer.width = Math.round(width * dpr);
    canvas.height = layer.height = Math.round(height * dpr);
    scale = Math.max(0.05, Math.min(width / VIEW.w, height / VIEW.h));
    offsetX = (width - VIEW.w * scale) / 2 - VIEW.x * scale;
    offsetY = (height - VIEW.h * scale) / 2 - VIEW.y * scale;
    sizeK = Math.min(1.35, Math.max(1, 0.8 / scale));
  }

  function resolve(target: AtlasTarget | null): Pivot | null {
    if (!target) return null;
    if (target.type === 'hub') return { kind: 'hub' };
    const id = target.type === 'brain' ? target.id : target.brainId;
    const planet = layout.planets.find((p) => p.id === id);
    if (!planet) return null;
    if (target.type === 'brain') return { kind: 'brain', planet };
    const moon = planet.moons[target.index];
    return moon ? { kind: 'item', planet, moon } : null;
  }

  function spawnPulse(to: Spot): void {
    pulses.push({ from: hub, to, t: 0, speed: 0.72 + Math.random() * 0.22 });
  }

  function spawnWalker(near: Spot | null): void {
    const pool = near
      ? meshEdges.filter((e) => {
          const a = meshPts[e.a]!;
          const b = meshPts[e.b]!;
          return Math.hypot((a.x + b.x) / 2 - near.x, (a.y + b.y) / 2 - near.y) < 80;
        })
      : meshEdges;
    const edge = pool[Math.floor(Math.random() * pool.length)];
    if (!edge) return;
    walkers.push({
      edge,
      from: edge.a,
      to: edge.b,
      t: 0,
      speed: 0.55 + Math.random() * 0.4,
      hops: 3 + Math.floor(Math.random() * 4),
    });
  }

  function trace(poly: Pt[], close: boolean): void {
    const first = poly[0];
    if (!first) return;
    ctx.beginPath();
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i]![0], poly[i]![1]);
    if (close) ctx.closePath();
  }

  function roundedRect(x: number, y: number, w: number, h: number, r: number): void {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  /** Segmented circular HUD ring — futuristic precision telemetry accent. */
  function segmentedRing(
    cx: number,
    cy: number,
    radius: number,
    segments: number,
    arcSpan: number,
    rotation: number,
  ): void {
    const step = (Math.PI * 2) / segments;
    for (let s = 0; s < segments; s++) {
      const start = rotation + s * step;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, start, start + arcSpan);
      ctx.stroke();
    }
  }

  /** Points the camera: during the opening everything is drawn larger, about the hub. */
  function aim(): void {
    if (camera === 1) return;
    ctx.translate(hub.x, hub.y);
    ctx.scale(camera, camera);
    ctx.translate(-hub.x, -hub.y);
  }

  function font(size: number, weight: number): string {
    return `${weight} ${px(size)}px ${fontFamily}`;
  }

  function textWidth(text: string, size: number, weight = 500): number {
    ctx.font = font(size, weight);
    return ctx.measureText(text).width;
  }

  /** Glassmorphic rounded HUD pill with hairline border, keeping labels crisp over the mesh. */
  function hudPill(
    x: number,
    y: number,
    w: number,
    h: number,
    backing: number,
    borderColour: string,
  ): void {
    roundedRect(x - w / 2, y - h / 2, w, h, px(4));
    ctx.fillStyle = rgba(ground, backing);
    ctx.fill();
    ctx.lineWidth = px(0.8);
    ctx.strokeStyle = borderColour;
    ctx.stroke();
  }

  /** Single-line HUD label tag (used for the central FIBONAX hub). */
  function label(
    text: string,
    x: number,
    y: number,
    size: number,
    colour: string,
    weight = 500,
    backing = 0.78,
    border = rgba(fibre, 0.24),
  ): void {
    ctx.font = font(size, weight);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + px(12);
    const h = px(size) * 1.65;
    hudPill(x, y, w, h, backing, border);
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y);
  }

  /** `dt` moves the animation and is zero while paused; `real` is the true frame time, so labels still settle. */
  function draw(dt: number, real: number): void {
    if (width < 1 || height < 1) return;
    const pivot = hover ?? selected;
    const centre = pivot?.kind === 'brain' ? pivot.planet : null;
    const planetLit = (p: Planet): boolean => !pivot || pivot.kind === 'hub' || pivot.planet === p;
    const linked = (p: Planet): boolean => pivot !== null && (pivot.kind === 'hub' || pivot.planet === p);
    const { planets } = layout;
    const opening = introTime < INTRO_SECONDS ? introFrame(introTime) : OPEN;
    const steps: PlanetIntro[] = planets.map((_, i) =>
      introTime < INTRO_SECONDS ? planetIntro(introTime, i, planets.length) : SETTLED,
    );

    // Highlights ease in and out on the true frame time, so they settle even while paused.
    const ease = Math.min(1, real * FADE_RATE);
    focusLevel += ((pivot ? 1 : 0) - focusLevel) * ease;
    hubLevel += ((pivot?.kind === 'hub' ? 1 : 0) - hubLevel) * ease;
    itemLevel += ((pivot?.kind === 'item' ? 1 : 0) - itemLevel) * ease;
    planets.forEach((p, i) => {
      const view = views[i]!;
      const glowTarget = !pivot ? 0.9 : p === centre ? 1.3 : planetLit(p) ? 0.8 : 0.2;
      view.glow += (glowTarget - view.glow) * ease;
      view.lit += ((planetLit(p) ? 1 : 0) - view.lit) * ease;
      view.focus += ((p === centre ? 1 : 0) - view.focus) * ease;
      view.link += ((linked(p) ? 1 : 0) - view.link) * ease;
      view.moonsLit += ((!pivot || p === centre ? 1 : 0) - view.moonsLit) * ease;
    });

    camera = opening.camera;
    ctx = main!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    aim();

    // Spatial HUD grid: radially vignetted so edges dissolve cleanly into space,
    // paired with whisper-faint concentric range rings centred on the Fibonax hub.
    ctx.globalAlpha = opening.grid;
    const gridFade = ctx.createRadialGradient(hub.x, hub.y, 40, hub.x, hub.y, 380);
    gridFade.addColorStop(0, rgba(glow, 0.042));
    gridFade.addColorStop(0.65, rgba(glow, 0.02));
    gridFade.addColorStop(1, rgba(glow, 0));
    ctx.strokeStyle = gridFade;
    ctx.lineWidth = px(0.8);
    ctx.beginPath();
    for (let x = 150; x <= 850; x += 50) {
      ctx.moveTo(x, 80);
      ctx.lineTo(x, 760);
    }
    for (let y = 100; y <= 750; y += 50) {
      ctx.moveTo(150, y);
      ctx.lineTo(850, y);
    }
    ctx.stroke();

    // Faint concentric HUD calibration rings and cardinal micro-ticks.
    ctx.strokeStyle = rgba(glow, 0.05);
    ctx.lineWidth = px(0.75);
    for (const range of [100, 175, 245]) {
      ctx.beginPath();
      ctx.arc(hub.x, hub.y, range, 0, Math.PI * 2);
      ctx.stroke();
    }
    const tickInner = 239;
    const tickOuter = 251;
    ctx.strokeStyle = rgba(spark, 0.09);
    ctx.beginPath();
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      ctx.moveTo(hub.x + tickInner * ca, hub.y + tickInner * sa);
      ctx.lineTo(hub.x + tickOuter * ca, hub.y + tickOuter * sa);
    }
    ctx.stroke();

    // Glass head: soft inner light, a wireframe skin and a hairline outline
    // with the ears. All three fade to nothing just below the brain.
    ctx.globalAlpha = opening.head;
    const headLight = ctx.createLinearGradient(0, 142, 0, 700);
    headLight.addColorStop(0, rgba(glow, 0.025));
    headLight.addColorStop(0.45, rgba(glow, 0.048));
    headLight.addColorStop(1, rgba(glow, 0));
    trace(scene.head, true);
    ctx.fillStyle = headLight;
    ctx.fill();
    const skin = (y: number): number =>
      (0.3 + 0.7 * Math.min(1, Math.max(0, (y - 150) / 480))) * Math.min(1, Math.max(0, (700 - y) / 90));
    ctx.lineWidth = px(0.7);
    for (const [a, b] of scene.faceEdges) {
      const A = scene.facePts[a]!;
      const B = scene.facePts[b]!;
      ctx.strokeStyle = rgba(spark, 0.065 * skin((A.y + B.y) / 2));
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(B.x, B.y);
      ctx.stroke();
    }
    for (const p of scene.facePts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, px(0.95), 0, Math.PI * 2);
      ctx.fillStyle = rgba(mesh, 0.22 * skin(p.y));
      ctx.fill();
    }
    const headLine = ctx.createLinearGradient(0, 142, 0, 700);
    headLine.addColorStop(0, rgba(fibre, 0.12));
    headLine.addColorStop(0.55, rgba(fibre, 0.28));
    headLine.addColorStop(0.84, rgba(fibre, 0.34));
    headLine.addColorStop(1, rgba(fibre, 0));
    trace(scene.head, true);
    ctx.lineWidth = px(1.1);
    ctx.strokeStyle = headLine;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();

    // The brain is drawn on its own layer, so the brainstem can fade out
    // without cutting a hole in the head.
    ctx = layerCtx!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    aim();

    // Lobes: a faint fill, with the sulci as soft dark grooves under the mesh channels.
    const fillLobe = (key: RegionKey): void => {
      const region = scene.regions[key];
      trace(region.poly, true);
      ctx.fillStyle = rgba(glow, 0.04);
      ctx.fill();
      ctx.strokeStyle = rgba(ground, 0.5);
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      for (const sulcus of region.sulci) {
        trace(sulcus, false);
        ctx.stroke();
      }
      ctx.lineCap = 'butt';
    };
    // Neural mesh, one stroke per lobe and depth band — kept crisp and
    // understated so the orbital telemetry reads cleanly above it.
    const strokeMesh = (key: RegionKey): void => {
      ctx.lineWidth = px(0.75);
      for (let band = 0; band < 4; band++) {
        ctx.strokeStyle = rgba(glow, mix(0.115, 0.07, focusLevel) * BAND[band]!);
        ctx.beginPath();
        for (const e of scene.edgesByRegion[key]) {
          if (e.band !== band) continue;
          const A = meshPts[e.a]!;
          const B = meshPts[e.b]!;
          ctx.moveTo(A.x, A.y);
          ctx.lineTo(B.x, B.y);
        }
        ctx.stroke();
      }
    };
    // Mesh nodes, with a calm slow shimmer.
    const dotMesh = (key: RegionKey): void => {
      const base = mix(0.36, 0.22, focusLevel);
      const r = px(key === 'cb' ? 0.95 : 1.15);
      for (let band = 0; band < 4; band++) {
        ctx.fillStyle = rgba(mesh, base * BAND[band]!);
        ctx.beginPath();
        for (const p of scene.ptsByRegion[key]) {
          if (p.band !== band) continue;
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.fillStyle = rgba(glow, base * 0.35);
      ctx.beginPath();
      for (const p of scene.ptsByRegion[key]) {
        if (Math.sin(time * 0.85 + p.pulse) > 0.975) {
          ctx.moveTo(p.x + r * 2.2, p.y);
          ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    };
    // Where a Brain passes, the tissue around it softly illuminates across 6
    // smooth steps so edges never pop harshly as Brains glide.
    for (let i = 0; i < meshPts.length; i++) {
      const p = meshPts[i]!;
      let level = 0;
      for (let k = 0; k < planets.length; k++) {
        const planet = planets[k]!;
        const d = Math.hypot(p.x - planet.x, p.y - planet.y);
        if (d < GLOW_REACH) {
          const f = 1 - d / GLOW_REACH;
          const w = f * f * views[k]!.glow;
          if (w > level) level = w;
        }
      }
      glowLevel[i] = Math.max(0, Math.min(GLOW_STEPS, Math.round(level * GLOW_STEPS)));
    }
    const glowMesh = (stem: boolean): void => {
      for (let level = 1; level <= GLOW_STEPS; level++) {
        ctx.strokeStyle = rgba(spark, 0.045 * level);
        ctx.lineWidth = px(0.9);
        ctx.beginPath();
        for (const e of meshEdges) {
          if ((e.region === 'stem') !== stem || Math.round((glowLevel[e.a]! + glowLevel[e.b]!) / 2) !== level) continue;
          const A = meshPts[e.a]!;
          const B = meshPts[e.b]!;
          ctx.moveTo(A.x, A.y);
          ctx.lineTo(B.x, B.y);
        }
        ctx.stroke();
        const r = px(1.15 + level * 0.12);
        ctx.fillStyle = rgba(mesh, 0.095 * level);
        ctx.beginPath();
        for (let i = 0; i < meshPts.length; i++) {
          const p = meshPts[i]!;
          if ((p.region === 'stem') !== stem || glowLevel[i] !== level) continue;
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    };

    // Cerebrum and cerebellum first, under one silhouette: a soft glow and a hairline.
    for (const key of scene.body) fillLobe(key);
    ctx.save();
    trace(scene.outline, true);
    ctx.clip();
    planets.forEach((p, i) => {
      const reach = 88;
      const light = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, reach);
      light.addColorStop(0, rgba(glow, 0.085 * views[i]!.glow));
      light.addColorStop(1, rgba(glow, 0));
      ctx.fillStyle = light;
      ctx.fillRect(p.x - reach, p.y - reach, reach * 2, reach * 2);
    });
    // Subtle holographic scan wave drifting calmly through the cortex once settled.
    if (opening.wave >= 1) {
      const phase = (time % SCAN_PERIOD) / SCAN_PERIOD;
      const scanY = 170 + phase * 520;
      const scanFade = Math.sin(Math.PI * phase);
      const scan = ctx.createLinearGradient(0, scanY - 52, 0, scanY + 52);
      scan.addColorStop(0, rgba(glow, 0));
      scan.addColorStop(0.5, rgba(spark, 0.045 * scanFade));
      scan.addColorStop(1, rgba(glow, 0));
      ctx.fillStyle = scan;
      ctx.fillRect(280, scanY - 52, 440, 104);
    }
    ctx.restore();
    const silhouette = (): void => {
      trace(scene.outline, true);
      ctx.stroke();
    };
    ctx.strokeStyle = rgba(glow, 0.07);
    ctx.lineWidth = px(7);
    silhouette();
    ctx.strokeStyle = rgba(spark, 0.38);
    ctx.lineWidth = px(1);
    silhouette();
    for (const key of scene.body) strokeMesh(key);
    for (const key of scene.body) dotMesh(key);
    glowMesh(false);

    // The brainstem sits in front of the cerebellum: clear its footprint, then draw it on top.
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    trace(scene.stemHalo, true);
    ctx.fillStyle = rgba(ground, 1);
    ctx.fill();
    ctx.restore();
    fillLobe('stem');
    const stemSides = (): void => {
      for (const side of scene.stemSides) {
        trace(side, false);
        ctx.stroke();
      }
    };
    ctx.strokeStyle = rgba(glow, 0.07);
    ctx.lineWidth = px(7);
    stemSides();
    ctx.strokeStyle = rgba(spark, 0.38);
    ctx.lineWidth = px(1);
    stemSides();
    strokeMesh('stem');
    dotMesh('stem');
    glowMesh(true);

    // Firing: bright packets wandering along the mesh.
    for (let i = walkers.length - 1; i >= 0; i--) {
      const w = walkers[i]!;
      w.t += w.speed * dt;
      let done = false;
      while (w.t >= 1) {
        w.hops -= 1;
        const options = scene.adjacency[w.to]!.filter((j) => meshEdges[j] !== w.edge);
        const next = meshEdges[options[Math.floor(Math.random() * options.length)] ?? -1];
        if (w.hops <= 0 || !next) {
          done = true;
          break;
        }
        w.edge = next;
        w.from = w.to;
        w.to = next.a === w.from ? next.b : next.a;
        w.t -= 1;
      }
      if (done) {
        walkers.splice(i, 1);
        continue;
      }
      const A = meshPts[w.from]!;
      const B = meshPts[w.to]!;
      const tail = Math.max(0, w.t - 0.6);
      const x = A.x + (B.x - A.x) * w.t;
      const y = A.y + (B.y - A.y) * w.t;
      const x0 = A.x + (B.x - A.x) * tail;
      const y0 = A.y + (B.y - A.y) * tail;
      const streak = ctx.createLinearGradient(x0, y0, x, y);
      streak.addColorStop(0, rgba(glow, 0));
      streak.addColorStop(1, rgba(spark, 0.65));
      ctx.strokeStyle = streak;
      ctx.lineWidth = px(1.1);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, px(3.6), 0, Math.PI * 2);
      ctx.fillStyle = rgba(glow, 0.16);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, px(1.35), 0, Math.PI * 2);
      ctx.fillStyle = rgba(mesh, 0.85);
      ctx.fill();
    }

    // The stem fades out at its foot: erased progressively, inside its own footprint only.
    const stemFade = ctx.createLinearGradient(0, 592, 0, 660);
    stemFade.addColorStop(0, rgba(ground, 0));
    stemFade.addColorStop(1, rgba(ground, 1));
    ctx.save();
    trace(scene.stemHalo, true);
    ctx.clip();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = stemFade;
    ctx.fillRect(440, 592, 120, 80);
    ctx.restore();

    // Opening: the brain shows only where the wave from the hub has reached,
    // and its front runs through the tissue as a band of light.
    if (opening.wave < 1) {
      const front = opening.wave * (brainReach + WAVE_EDGE);
      const reached = ctx.createRadialGradient(hub.x, hub.y, Math.max(0, front - WAVE_EDGE), hub.x, hub.y, front + 1);
      reached.addColorStop(0, rgba(ground, 1));
      reached.addColorStop(1, rgba(ground, 0));
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = reached;
      ctx.fillRect(-300, -300, 1600, 1600);
      ctx.restore();
      const band = ctx.createRadialGradient(hub.x, hub.y, Math.max(0, front - WAVE_EDGE), hub.x, hub.y, front + 1);
      band.addColorStop(0, rgba(spark, 0));
      band.addColorStop(0.8, rgba(spark, 0.24));
      band.addColorStop(1, rgba(spark, 0));
      ctx.save();
      trace(scene.outline, true);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = band;
      ctx.fillRect(-300, -300, 1600, 1600);
      ctx.restore();
    }

    // The golden spiral, under everything that moves: architectural blueprint
    // hairline that brightens smoothly when the Fibonax hub is focused.
    const fade = mix(1, 0.4, focusLevel);
    const spiralShown = opening.spiral < 1 ? SPIRAL.slice(0, Math.ceil(SPIRAL.length * opening.spiral)) : SPIRAL;
    if (spiralShown.length > 1) {
      trace(spiralShown, false);
      ctx.strokeStyle = rgba(goldLight, mix(0.04, 0.09, hubLevel) * fade);
      ctx.lineWidth = px(4);
      ctx.stroke();
      const spiralLine = ctx.createRadialGradient(SUN[0], SUN[1], 10, SUN[0], SUN[1], FAR[1]);
      spiralLine.addColorStop(0, rgba(goldLight, mix(0.14, 0.34, hubLevel) * fade));
      spiralLine.addColorStop(1, rgba(goldLight, mix(0.36, 0.72, hubLevel) * fade));
      ctx.strokeStyle = spiralLine;
      ctx.lineWidth = px(1.1);
      ctx.stroke();
    }
    const small = scale < 0.75;
    // The Fibonacci numbers its width follows, one at each quarter turn. Left out on a small stage.
    if (!small) {
      ctx.font = font(9.5, 500);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = rgba(goldLight, mix(0.36, 0.72, hubLevel) * fade * opening.spiral ** 2);
      for (const [psi, text] of QUARTERS) {
        const [x, y] = spiralPoint(psi, px(13));
        ctx.fillText(text, x, y);
      }
    }

    // Orbits: razor-sharp Kepler hairlines with the hub at a focus, subtle
    // aphelion markers where each meets the spiral, and a sleek tapered wake.
    planets.forEach((p, i) => {
      const view = views[i]!;
      const step = steps[i]!;
      if (step.orbit <= 0) return;
      const lit = Math.max(view.focus, hubLevel);
      if (lit > 0.04) {
        ctx.beginPath();
        ctx.ellipse(p.cx, p.cy, p.sa, p.sb, p.peri, -p.anomaly, -p.anomaly + Math.PI * 2 * step.orbit);
        ctx.lineWidth = px(4);
        ctx.strokeStyle = rgba(gold, 0.1 * lit);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.ellipse(p.cx, p.cy, p.sa, p.sb, p.peri, -p.anomaly, -p.anomaly + Math.PI * 2 * step.orbit);
      ctx.lineWidth = px(mix(0.75, 1.25, lit));
      ctx.strokeStyle = rgba(gold, mix(mix(0.035, 0.13, view.lit), 0.65, lit));
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.fx, p.fy, px(mix(1.5, 2.4, lit)), 0, Math.PI * 2);
      ctx.fillStyle = rgba(goldLight, mix(mix(0.08, 0.28, view.lit), 0.85, lit) * step.orbit);
      ctx.fill();
      const trail = view.lit * step.settle;
      if (trail < 0.02) return;
      const span = 48 / ((p.sa + p.sb) / 2);
      const segs = 16;
      const maxAlpha = mix(0.36, 0.68, lit);
      for (let k = 0; k < segs; k++) {
        const frac = 1 - k / segs;
        ctx.beginPath();
        ctx.ellipse(
          p.cx,
          p.cy,
          p.sa,
          p.sb,
          p.peri,
          -p.anomaly + (span * k) / segs,
          -p.anomaly + (span * (k + 1)) / segs + 0.004,
        );
        ctx.lineWidth = px(0.3 + 1.0 * frac);
        ctx.strokeStyle = rgba(goldLight, maxAlpha * frac * frac * trail);
        ctx.stroke();
      }
    });
    // The link to the hub, drawn as a clean gradient telemetry beam for Brains in play.
    planets.forEach((p, i) => {
      const link = views[i]!.link * steps[i]!.grow;
      if (link < 0.02) return;
      const beam = ctx.createLinearGradient(hub.x, hub.y, p.x, p.y);
      beam.addColorStop(0, rgba(fibre, 0.35 * link));
      beam.addColorStop(0.5, rgba(gold, 0.55 * link));
      beam.addColorStop(1, rgba(goldLight, 0.82 * link));
      ctx.beginPath();
      ctx.moveTo(hub.x, hub.y);
      ctx.lineTo(p.x, p.y);
      ctx.lineWidth = px(4);
      ctx.strokeStyle = rgba(gold, 0.1 * link);
      ctx.stroke();
      ctx.lineWidth = px(1.25);
      ctx.strokeStyle = beam;
      ctx.stroke();
    });
    // Sleek directional telemetry streaks travelling smoothly from the hub to a Brain.
    for (let i = pulses.length - 1; i >= 0; i--) {
      const pulse = pulses[i]!;
      pulse.t += pulse.speed * dt;
      if (pulse.t >= 1) {
        pulses.splice(i, 1);
        continue;
      }
      const u = easeInOutQuad(pulse.t);
      const u0 = Math.max(0, u - 0.16);
      const fadeEnd = Math.min(1, pulse.t * 8) * Math.min(1, (1 - pulse.t) * 6);
      const x = pulse.from.x + (pulse.to.x - pulse.from.x) * u;
      const y = pulse.from.y + (pulse.to.y - pulse.from.y) * u;
      const x0 = pulse.from.x + (pulse.to.x - pulse.from.x) * u0;
      const y0 = pulse.from.y + (pulse.to.y - pulse.from.y) * u0;
      const streak = ctx.createLinearGradient(x0, y0, x, y);
      streak.addColorStop(0, rgba(gold, 0));
      streak.addColorStop(1, rgba(goldLight, 0.85 * fadeEnd));
      ctx.strokeStyle = streak;
      ctx.lineWidth = px(1.4);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, px(4.5), 0, Math.PI * 2);
      ctx.fillStyle = rgba(gold, 0.18 * fadeEnd);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, px(1.6), 0, Math.PI * 2);
      ctx.fillStyle = rgba(goldLight, 0.95 * fadeEnd);
      ctx.fill();
    }

    // The hub: precision holographic core with counter-rotating calibration arcs.
    const hubAlpha = mix(1, 0.3, itemLevel);
    const hubR = (unit(HUB_RADIUS) + px(2) * hubLevel) * opening.hub;
    if (opening.flash > 0.01) {
      const reach = unit(HUB_RADIUS) * 16;
      const flash = ctx.createRadialGradient(hub.x, hub.y, 0, hub.x, hub.y, reach);
      flash.addColorStop(0, rgba(fibre, 0.55 * opening.flash));
      flash.addColorStop(0.3, rgba(spark, 0.16 * opening.flash));
      flash.addColorStop(1, rgba(spark, 0));
      ctx.beginPath();
      ctx.arc(hub.x, hub.y, reach, 0, Math.PI * 2);
      ctx.fillStyle = flash;
      ctx.fill();
    }
    if (opening.ringAlpha > 0.01) {
      const radius = Math.max(hubR, opening.ringReach * RING_REACH);
      ctx.beginPath();
      ctx.arc(hub.x, hub.y, radius, 0, Math.PI * 2);
      ctx.lineWidth = px(10);
      ctx.strokeStyle = rgba(spark, 0.06 * opening.ringAlpha);
      ctx.stroke();
      ctx.lineWidth = px(1.2);
      ctx.strokeStyle = rgba(fibre, 0.48 * opening.ringAlpha);
      ctx.stroke();
    }
    const corona = ctx.createRadialGradient(hub.x, hub.y, hubR * 0.6, hub.x, hub.y, hubR * 4.6);
    corona.addColorStop(0, rgba(fibre, 0.38 * hubAlpha));
    corona.addColorStop(0.38, rgba(glow, 0.14 * hubAlpha));
    corona.addColorStop(1, rgba(glow, 0));
    ctx.beginPath();
    ctx.arc(hub.x, hub.y, hubR * 4.6, 0, Math.PI * 2);
    ctx.fillStyle = corona;
    ctx.fill();
    // Counter-rotating segmented telemetry rings around the Fibonax core.
    ctx.lineWidth = px(0.85);
    ctx.strokeStyle = rgba(fibre, mix(0.34, 0.72, hubLevel) * hubAlpha);
    segmentedRing(hub.x, hub.y, hubR + px(5.5), 3, 1.25, time * 0.22);
    ctx.lineWidth = px(0.7);
    ctx.strokeStyle = rgba(spark, mix(0.18, 0.52, hubLevel) * hubAlpha);
    segmentedRing(hub.x, hub.y, hubR + px(10), 3, 0.9, -time * 0.14 + 0.6);
    // Contrast moat + luminous 3D-shaded holographic sphere core.
    ctx.beginPath();
    ctx.arc(hub.x, hub.y, hubR + px(1.4), 0, Math.PI * 2);
    ctx.fillStyle = rgba(ground, 0.92 * hubAlpha);
    ctx.fill();
    if (hubR > 0.1) {
      const coreGrad = ctx.createRadialGradient(
        hub.x - hubR * 0.28,
        hub.y - hubR * 0.28,
        hubR * 0.08,
        hub.x,
        hub.y,
        hubR,
      );
      coreGrad.addColorStop(0, rgba(fibre, hubAlpha));
      coreGrad.addColorStop(0.62, rgba(mesh, 0.95 * hubAlpha));
      coreGrad.addColorStop(1, rgba(spark, 0.88 * hubAlpha));
      ctx.beginPath();
      ctx.arc(hub.x, hub.y, hubR, 0, Math.PI * 2);
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.lineWidth = px(0.75);
      ctx.strokeStyle = rgba(fibre, 0.75 * hubAlpha);
      ctx.stroke();
    }
    // Its name fades out while a Brain passes over it and comes back after, so
    // the two never fight for the same spot. A small stage leaves it out.
    const nameSize = small ? 9.5 : 10.5;
    const hubLabelY = hub.y - hubR - px(20);
    const hubLabelW = textWidth('FIBONAX', nameSize + 0.5) + px(12);
    const hubPad = hubR + px(11);
    let room = 1;
    for (const p of planets) {
      room = Math.min(room, (Math.hypot(p.x - hub.x, p.y - hubLabelY) - unit(p.reach) - px(14)) / px(16));
    }
    room *= opening.spiral;
    if (!small && room > 0) {
      label(
        'FIBONAX',
        hub.x,
        hubLabelY,
        nameSize + 0.5,
        rgba(fibre, mix(0.9, 0.3, itemLevel) * room),
        500,
        0.78 * room,
        rgba(fibre, mix(0.26, 0.65, hubLevel) * room),
      );
    }

    // Brains: sculpted luminous orbital nodes with hairline moon rings and
    // a precision target reticle when focused.
    planets.forEach((p, i) => {
      const view = views[i]!;
      const step = steps[i]!;
      if (step.grow <= 0) return;
      const alpha = mix(0.2, 1, view.lit);
      const r = (unit(p.r) + px(2) * view.focus) * step.grow;
      ctx.lineWidth = px(0.55);
      ctx.strokeStyle = rgba(spark, mix(mix(0.025, 0.085, view.lit), 0.32, view.focus) * step.moons);
      for (const ring of p.rings) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, unit(ring), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (p.belt) {
        ctx.setLineDash([px(1.2), px(3)]);
        ctx.lineWidth = px(1.2);
        ctx.strokeStyle = rgba(spark, mix(0.05, 0.28, view.lit) * Math.min(1, step.moons));
        ctx.beginPath();
        ctx.arc(p.x, p.y, unit(p.belt), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const links = view.focus * step.moons;
      if (links > 0.02) {
        ctx.lineWidth = px(0.75);
        ctx.strokeStyle = rgba(spark, 0.42 * links);
        ctx.beginPath();
        for (const moon of p.moons) {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(moon.x, moon.y);
        }
        ctx.stroke();
      }
      if (pivot?.kind === 'item' && pivot.planet === p) {
        ctx.lineWidth = px(1.1);
        ctx.strokeStyle = rgba(spark, 0.8);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(pivot.moon.x, pivot.moon.y);
        ctx.stroke();
      }
      if (view.lit > 0.02) {
        const halo = ctx.createRadialGradient(p.x, p.y, r * 0.8, p.x, p.y, r * 3.1);
        halo.addColorStop(0, rgba(gold, mix(0.25, 0.48, view.focus) * view.lit));
        halo.addColorStop(1, rgba(gold, 0));
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.1, 0, Math.PI * 2);
        ctx.fillStyle = halo;
        ctx.fill();
      }
      // Subtle precision collar ring around each Brain orb.
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + px(2.6), 0, Math.PI * 2);
      ctx.lineWidth = px(0.65);
      ctx.strokeStyle = rgba(goldLight, mix(0.24, 0.72, view.focus) * alpha);
      ctx.stroke();
      // Rotating segmented target reticle when this Brain is hovered or selected.
      if (view.focus > 0.02) {
        ctx.lineWidth = px(0.9);
        ctx.strokeStyle = rgba(goldLight, 0.68 * view.focus);
        segmentedRing(p.x, p.y, r + px(6), 3, 1.05, time * 0.45 + i);
      }
      // Landing: a delicate ripple spreads out from the Brain as it reaches its orbit.
      if (step.ripple > 0) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + px(3) + unit(24) * step.ripple, 0, Math.PI * 2);
        ctx.lineWidth = px(1);
        ctx.strokeStyle = rgba(goldLight, 0.6 * (1 - step.ripple));
        ctx.stroke();
      }
      // Contrast moat + 3D-shaded spherical golden orb.
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + px(1.3), 0, Math.PI * 2);
      ctx.fillStyle = rgba(ground, 0.9 * alpha);
      ctx.fill();
      if (r > 0.1) {
        const orb = ctx.createRadialGradient(
          p.x - r * 0.3,
          p.y - r * 0.3,
          r * 0.08,
          p.x,
          p.y,
          r,
        );
        orb.addColorStop(0, rgba(goldLight, alpha));
        orb.addColorStop(0.55, rgba(gold, alpha));
        orb.addColorStop(1, rgba(gold, 0.76 * alpha));
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = orb;
        ctx.fill();
        ctx.lineWidth = px(0.65);
        ctx.strokeStyle = rgba(goldLight, 0.55 * alpha);
        ctx.stroke();
      }
    });
    // Items: luminous satellite moons with delicate cyan bloom.
    planets.forEach((p, i) => {
      const view = views[i]!;
      const out = Math.min(1.15, steps[i]!.moons);
      if (out <= 0.01) return;
      for (const moon of p.moons) {
        const picked = pivot?.kind === 'item' && pivot.moon === moon;
        const alpha = picked ? 1 : mix(0.16, 0.92, view.moonsLit);
        const r = (unit(1.9) + (picked ? px(1.6) : 0)) * out;
        if (alpha > 0.3) {
          ctx.beginPath();
          ctx.arc(moon.x, moon.y, r * 2.4, 0, Math.PI * 2);
          ctx.fillStyle = rgba(glow, (picked ? 0.28 : 0.14) * alpha);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(moon.x, moon.y, r + px(1), 0, Math.PI * 2);
        ctx.fillStyle = rgba(ground, 0.88 * alpha);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(moon.x, moon.y, r, 0, Math.PI * 2);
        ctx.fillStyle = rgba(picked ? fibre : spark, alpha);
        ctx.fill();
      }
    });
    // Brain labels last, as unified glass HUD pills that prefer radiating
    // outward from the hub so the centre stays open and labels stop jumping.
    const taken: Box[] = [[hub.x - hubPad, hub.y - hubPad, hub.x + hubPad, hub.y + hubPad]];
    if (!small) taken.push([hub.x - hubLabelW / 2, hubLabelY - px(11), hub.x + hubLabelW / 2, hubLabelY + px(11)]);
    const nameOnly = small || planets.length > ROOMY;
    const order = planets.map((_, i) => i);
    if (pivot && pivot.kind !== 'hub') {
      const first = planets.indexOf(pivot.planet);
      order.splice(order.indexOf(first), 1);
      order.unshift(first);
    }
    for (const i of order) {
      const p = planets[i]!;
      const view = views[i]!;
      // A Brain still on its way out has no name yet, and takes no room.
      const settle = steps[i]!.settle;
      if (settle < 0.02) continue;
      const inPlay = pivot !== null && pivot.kind !== 'hub' && pivot.planet === p;
      const name = clip(p.name, nameOnly ? 16 : 18).toUpperCase();
      const count = plural(p.itemCount);
      const w = Math.max(textWidth(name, nameSize), nameOnly ? 0 : textWidth(count, 9.5, 400)) + px(12);
      const h = px(nameOnly ? 18 : 30);
      const gap = unit(p.reach) + px(5);
      const slots: Pt[] = [
        [0, gap + h / 2],
        [0, -gap - h / 2],
        [gap + w / 2, 0],
        [-gap - w / 2, 0],
      ];
      // Rank candidate sides radially outward from the hub so labels fan out around the perimeter.
      const dx = p.x - hub.x;
      const dy = p.y - hub.y;
      const rankedSlots = [0, 1, 2, 3].sort((a, b) => {
        const sa = slots[a]!;
        const sb = slots[b]!;
        const da = (sa[0] * dx + sa[1] * dy) / (Math.hypot(sa[0], sa[1]) || 1);
        const db = (sb[0] * dx + sb[1] * dy) / (Math.hypot(sb[0], sb[1]) || 1);
        return db - da;
      });
      const free = (k: number): boolean => {
        const slot = slots[k]!;
        const cx = p.x + slot[0];
        const cy = p.y + slot[1];
        const x0 = cx - w / 2;
        const y0 = cy - h / 2;
        const x1 = cx + w / 2;
        const y1 = cy + h / 2;
        for (const box of taken) if (overlaps(x0, y0, x1, y1, box)) return false;
        for (const other of planets) {
          const reach = unit(other.reach) + px(2);
          if (other !== p && overlaps(x0, y0, x1, y1, [other.x - reach, other.y - reach, other.x + reach, other.y + reach])) return false;
        }
        return true;
      };
      const fresh = view.lx === null || view.ly === null;
      if (fresh) view.slot = rankedSlots[0]!;
      let room = free(view.slot);
      if (!room) {
        const nextSlot = rankedSlots.find((k) => free(k));
        if (nextSlot !== undefined) {
          view.slot = nextSlot;
          room = true;
        }
      }
      const [tx, ty] = slots[view.slot]!;
      const labelEase = fresh ? 1 : Math.min(1, real * 5);
      view.lx = (view.lx ?? tx) + (tx - (view.lx ?? tx)) * labelEase;
      view.ly = (view.ly ?? ty) + (ty - (view.ly ?? ty)) * labelEase;
      const wanted = room || inPlay ? 1 : 0;
      view.show = fresh ? wanted : view.show + (wanted - view.show) * Math.min(1, real * 6);
      if (view.show < 0.02) continue;
      if (wanted) taken.push([p.x + tx - w / 2, p.y + ty - h / 2, p.x + tx + w / 2, p.y + ty + h / 2]);
      const lx = p.x + view.lx;
      const ly = p.y + view.ly;
      const shown = view.show * settle;
      // Whisper-thin HUD leader tick connecting a focused Brain to its label pill.
      if (inPlay && shown > 0.2) {
        const ang = Math.atan2(ly - p.y, lx - p.x);
        const startR = unit(p.r) + px(8);
        const endDist = Math.max(startR, Math.hypot(lx - p.x, ly - p.y) - Math.min(w, h) * 0.45);
        if (endDist > startR + px(2)) {
          ctx.beginPath();
          ctx.moveTo(p.x + Math.cos(ang) * startR, p.y + Math.sin(ang) * startR);
          ctx.lineTo(p.x + Math.cos(ang) * endDist, p.y + Math.sin(ang) * endDist);
          ctx.lineWidth = px(0.75);
          ctx.strokeStyle = rgba(goldLight, 0.45 * shown);
          ctx.stroke();
        }
      }
      const borderColour = inPlay
        ? rgba(goldLight, 0.62 * shown)
        : rgba(gold, mix(0.1, 0.24, view.lit) * shown);
      hudPill(lx, ly, w, h, 0.8 * shown, borderColour);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = font(nameSize, 500);
      ctx.fillStyle = rgba(goldLight, mix(0.28, inPlay ? 1 : 0.82, view.lit) * shown);
      ctx.fillText(name, lx, nameOnly ? ly : ly - px(5.5));
      if (!nameOnly) {
        ctx.font = font(9.5, 400);
        ctx.fillStyle = rgba(muted, mix(0.28, 0.85, view.lit) * shown);
        ctx.fillText(count, lx, ly + px(7));
      }
    }
    ctx.restore();

    ctx = main!;
    ctx.drawImage(layer, 0, 0, width, height);
  }

  /** Puts every Brain and item where the clock says, and during the opening on its way out from the hub. */
  function place(): void {
    placeOrbits(layout, orbitTime, unit);
    if (introTime >= INTRO_SECONDS) return;
    const count = layout.planets.length;
    layout.planets.forEach((p, i) => {
      const step = planetIntro(introTime, i, count);
      const x = hub.x + (p.x - hub.x) * step.flight;
      const y = hub.y + (p.y - hub.y) * step.flight;
      for (const moon of p.moons) {
        moon.x = x + (moon.x - p.x) * step.moons;
        moon.y = y + (moon.y - p.y) * step.moons;
      }
      p.x = x;
      p.y = y;
    });
  }

  // The frame loop: the orbits turn, the mesh fires, gold packets leave the
  // hub. Pointing at something holds the orbits still, so a Brain is easy to catch.
  let last = performance.now();
  let sincePulse = 0;
  let frameId = 0;
  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (running) {
      time += dt;
      introTime = Math.min(INTRO_SECONDS, introTime + dt);
      if (!hover) orbitTime += dt;
      const pivot = hover ?? selected;
      const centre = pivot?.kind === 'brain' ? pivot.planet : null;
      if (walkers.length < MAX_WALKERS && Math.random() < 0.08) spawnWalker(centre && Math.random() < 0.7 ? centre : null);
      sincePulse += dt;
      // No packets while the Brains are still flying out: they would chase a moving target.
      if (sincePulse > PULSE_INTERVAL && layout.planets.length && introTime >= INTRO_SECONDS) {
        sincePulse = 0;
        spawnPulse(layout.planets[Math.floor(Math.random() * layout.planets.length)]!);
      }
    }
    place();
    draw(running ? dt : 0, dt);
    frameId = requestAnimationFrame(frame);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  frameId = requestAnimationFrame(frame);

  return {
    setBrains(inputs) {
      layout = layoutOrbits(inputs);
      views = layout.planets.map(() => ({
        glow: 1,
        lit: 1,
        focus: 0,
        link: 0,
        moonsLit: 1,
        slot: 0,
        lx: null,
        ly: null,
        show: 1,
      }));
      // Packets in flight belong to Brains that may be gone.
      pulses.length = 0;
      place();
      hover = resolve(hoverTarget);
      selected = resolve(selectedTarget);
    },
    setSelected(target) {
      selectedTarget = target;
      selected = resolve(target);
      if (!selected) return;
      if (selected.kind === 'hub') layout.planets.forEach((p) => spawnPulse(p));
      else spawnPulse(selected.planet);
      if (selected.kind === 'brain' && running) for (let i = 0; i < 3; i++) spawnWalker(selected.planet);
    },
    setHover(target) {
      hoverTarget = target;
      hover = resolve(target);
    },
    setRunning(on) {
      running = on;
    },
    hitTest(clientX, clientY) {
      const box = canvas.getBoundingClientRect();
      const x = hub.x + ((clientX - box.left - offsetX) / scale - hub.x) / camera;
      const y = hub.y + ((clientY - box.top - offsetY) / scale - hub.y) / camera;
      let best: AtlasHit | null = null;
      let bestDistance = Infinity;
      const test = (target: AtlasTarget, at: Spot, radius: number): void => {
        const d = Math.hypot(at.x - x, at.y - y);
        if (d < radius && d < bestDistance) {
          best = {
            target,
            x: offsetX + (hub.x + (at.x - hub.x) * camera) * scale,
            y: offsetY + (hub.y + (at.y - hub.y) * camera) * scale,
          };
          bestDistance = d;
        }
      };
      test({ type: 'hub' }, hub, unit(HUB_RADIUS) + px(8));
      for (const p of layout.planets) {
        test({ type: 'brain', id: p.id }, p, unit(p.r) + px(6));
        p.moons.forEach((moon, index) => {
          // A moon is nameless until the items load: nothing to say about it yet.
          if (moon.name !== null) test({ type: 'item', brainId: p.id, index }, moon, unit(2.1) + px(6));
        });
      }
      return best;
    },
    destroy() {
      cancelAnimationFrame(frameId);
      observer.disconnect();
    },
  };
}
