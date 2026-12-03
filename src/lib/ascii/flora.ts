// Trees and the seasons. Each kind of tree knows how it looks on any day of the
// year: when it leafs out, blossoms, turns and drops its leaves. The day of year is
// shifted by half a year in the southern hemisphere, so "sdoy" 0 is always midwinter-ish.

export type RGB = [number, number, number];
export type TreeKind =
  | "deciduous" | "plane" | "maple" | "ginkgo" | "sakura" | "jacaranda"
  | "evergreen" | "pine" | "cypress" | "eucalyptus" | "palm" | "raintree";

export type Foliage = {
  dens: number;      // 0 bare .. 1 full crown
  turn: number;      // 0 green .. 1 fully in autumn colour
  bloom: number;     // share of crown in flower
  fall: number;      // how hard leaves (or petals) are falling, 0..1
  leaf: RGB;         // current green
  autumn: RGB[];
  bloomC: RGB;
  fallC: RGB[];      // colours of what falls
  litter: number;    // fallen leaves/petals on the ground, 0..1
  woody: boolean;    // show branches when bare
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const ramp = (x: number, a: number, b: number) => clamp((x - a) / (b - a));
const bump = (x: number, a: number, b: number) => { const t = ramp(x, a, b); return Math.sin(t * Math.PI); };
const mixc = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const SPRING: RGB = [.55, .78, .32], SUMMER: RGB = [.22, .5, .2], LATE: RGB = [.3, .46, .18];
const AUTUMN: Record<string, RGB[]> = {
  maple: [[.86, .14, .1], [.92, .3, .1], [.72, .08, .14], [.95, .45, .12]],
  ginkgo: [[.98, .82, .2], [.95, .72, .12], [.99, .88, .35]],
  plane: [[.84, .6, .2], [.68, .44, .18], [.9, .52, .14], [.58, .36, .16]],
  generic: [[.92, .48, .12], [.85, .2, .1], [.95, .75, .2], [.62, .34, .14]],
  sakura: [[.9, .4, .15], [.82, .22, .14], [.95, .6, .2]],
};

/** How a tree of this kind looks on (hemisphere-adjusted) day `d`. `shift` moves autumn later/earlier for the city. */
export function foliage(kind: TreeKind, d: number, shift: number): Foliage {
  const base = (): Foliage => ({ dens: 1, turn: 0, bloom: 0, fall: 0, leaf: SUMMER, autumn: AUTUMN.generic, bloomC: [1, 1, 1], fallC: AUTUMN.generic, litter: 0, woody: false });
  switch (kind) {
    case "evergreen": return { ...base(), leaf: mixc([.1, .3, .17], [.08, .22, .14], bump(d, -60, 60)) };
    case "pine": return { ...base(), leaf: [.1, .28, .16] };
    case "cypress": return { ...base(), leaf: [.12, .3, .2] };
    case "eucalyptus": return { ...base(), leaf: [.42, .56, .45] };
    case "palm": return { ...base(), leaf: [.3, .52, .22] };
    case "raintree": {
      // tropical: always lush, with a scatter of bougainvillea-like flowers
      return { ...base(), leaf: [.18, .52, .2], bloom: 0.1, bloomC: [.92, .25, .62] };
    }
    case "jacaranda": {
      // Sydney jacarandas: purple from late October to early December (sdoy ~112-158)
      const bloom = bump(d, 108, 162);
      return { ...base(), dens: 1 - 0.35 * ramp(d, 60, 100) * (1 - ramp(d, 120, 160)), leaf: [.28, .52, .22], bloom: bloom * 0.85, bloomC: [.58, .44, .9], fall: ramp(d, 130, 150) * (1 - ramp(d, 158, 168)) * 0.8, fallC: [[.58, .44, .9], [.66, .52, .95]], litter: bump(d, 125, 175) * 0.8 };
    }
    default: break;
  }
  // deciduous kinds
  const autumn = kind === "maple" ? AUTUMN.maple : kind === "ginkgo" ? AUTUMN.ginkgo : kind === "plane" ? AUTUMN.plane : kind === "sakura" ? AUTUMN.sakura : AUTUMN.generic;
  const sh = shift + (kind === "sakura" ? -12 : kind === "ginkgo" ? 4 : 0);
  const out = 95 + (kind === "sakura" ? 8 : 0);              // leaf-out starts
  const t0 = 278 + sh, t1 = 312 + sh;                          // turning
  const d0 = 296 + sh, d1 = 342 + sh;                          // dropping
  let dens = d < out ? 0.04 : d < out + 30 ? lerp(0.04, 1, ramp(d, out, out + 30)) : d < d0 ? 1 : lerp(1, 0.04, ramp(d, d0, d1));
  const turn = ramp(d, t0, t1);
  const leaf = d < out + 45 ? mixc(SPRING, SUMMER, ramp(d, out, out + 45)) : mixc(SUMMER, LATE, ramp(d, 200, t0));
  let bloom = 0, bloomC: RGB = [1, .78, .86], fall = bump(d, d0, d1 + 6), fallC = autumn, litter = clamp(ramp(d, d0, d1) * (1 - ramp(d, d1 + 25, d1 + 70)) + (d < 40 ? 0.15 * (1 - d / 40) : 0));
  if (kind === "sakura") {
    // cherry blossom: about two weeks of pink from late March, then petals fall
    bloom = bump(d, 80, 104);
    dens = Math.max(dens, bloom * 0.15);
    if (d > 92 && d < 110) { fall = Math.max(fall, bump(d, 92, 110)); fallC = [[1, .8, .88], [1, .9, .94]]; }
    litter = Math.max(litter, bump(d, 95, 118) * 0.7);
  }
  if (kind === "plane" || kind === "deciduous") { bloom = bump(d, 100, 115) * 0.15; bloomC = [.95, .95, .88]; }
  return { dens: clamp(dens), turn, bloom, fall, leaf, autumn, bloomC, fallC, litter, woody: true };
}

// ---------------------------------------------------------------- shapes
// A tree is built once into lists of cells, so drawing it every frame is just a loop.

export type Tree = {
  kind: TreeKind;
  layer: 0 | 1 | 2;        // 0 far shore, 1 near bank behind, 2 foreground
  cx: number; cy: number;  // crown centre (cells)
  r: number;               // crown radius (cells, vertical)
  base: number;            // ground row
  phase: number;
  // foliage cells
  fi: Int32Array; fx: Float32Array; fy: Float32Array; fn: Float32Array; fh: Float32Array;
  // wood cells (trunk always, branches when bare) and their glyphs
  wi: Int32Array; wg: Uint8Array; wTrunk: Uint8Array;
};

export type ShapeCtx = { cols: number; rows: number; aspect: number; hash: (x: number, y: number) => number; noise: (x: number, y: number) => number; gi: Record<string, number> };

/** Build one tree. aspect = cell height / cell width, so circles come out round. */
export function buildTree(kind: TreeKind, layer: 0 | 1 | 2, x: number, base: number, size: number, seed: number, c: ShapeCtx): Tree {
  const { cols, rows, aspect: A, hash, noise, gi } = c;
  const fI: number[] = [], fX: number[] = [], fY: number[] = [], fN: number[] = [], fH: number[] = [];
  const wI: number[] = [], wG: number[] = [], wT: number[] = [];
  const seen = new Set<number>();
  const rnd = (k: number) => hash(seed, k);
  const put = (px: number, py: number, nx: number, ny: number, n: number) => {
    px = Math.round(px); py = Math.round(py);
    if (px < 0 || py < 0 || px >= cols || py >= rows) return;
    const i = py * cols + px;
    if (seen.has(i)) return;
    seen.add(i); fI.push(i); fX.push(nx); fY.push(ny); fN.push(n); fH.push(hash(px * 7 + seed, py * 13));
  };
  const wood = new Set<number>();
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, trunk: boolean) => {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    const dx = x1 - x0, dy = y1 - y0;
    const g = Math.abs(dx) < Math.abs(dy) * 0.4 ? (trunk ? "|" : "|") : dx * dy < 0 ? "/" : "\\";
    for (let s = 0; s <= steps; s++) {
      const px = x0 + (dx * s) / steps, py = y0 + (dy * s) / steps;
      for (let k = -Math.floor(w / 2); k <= Math.floor((w - 1) / 2); k++) {
        const qx = Math.round(px + k), qy = Math.round(py);
        if (qx < 0 || qy < 0 || qx >= cols || qy >= rows) continue;
        const i = qy * cols + qx;
        if (wood.has(i)) continue;
        wood.add(i); wI.push(i); wG.push(gi[trunk && w > 2 ? (k === 0 ? "#" : "|") : g]); wT.push(trunk ? 1 : 0);
      }
    }
  };

  const r = size;                 // vertical radius in cells
  let cx = x, cy = base - r * (layer === 0 ? 1.05 : 1.6);
  const trunkW = layer === 2 ? Math.max(2, Math.round(r * 0.16 * A)) : layer === 1 ? Math.max(1, Math.round(r * 0.14 * A)) : 1;

  if (kind === "palm") {
    // tall curving trunk with a crown of drooping fronds
    const h = r * 3.2, lean = (rnd(1) - 0.5) * r * 1.6 * A;
    let px = x, py = base;
    for (let s = 1; s <= 12; s++) {
      const t = s / 12, nx = x + lean * t * t, ny = base - h * t;
      line(px, py, nx, ny, Math.max(1, trunkW - 1), true); px = nx; py = ny;
    }
    cx = px; cy = py;
    const fronds = 9;
    for (let f = 0; f < fronds; f++) {
      const ang = (f / fronds) * Math.PI * 2 + rnd(f + 10) * 0.4;
      const len = r * (1.1 + rnd(f + 20) * 0.5);
      for (let s = 0; s <= 20; s++) {
        const t = s / 20;
        const fx = cx + Math.cos(ang) * len * t * A;
        const fy = cy - Math.sin(ang) * len * t * 0.55 + len * 0.9 * t * t; // droop
        put(fx, fy, Math.cos(ang) * t, -Math.sin(ang) * t * 0.5 + t * t * 0.6, 0.1 + 0.2 * t);
        if (s % 3 === 0 && t > 0.2) { put(fx, fy + 1, Math.cos(ang) * t, 0.5, 0.25); }
      }
    }
    put(cx, cy, 0, 0, 0); put(cx - 1, cy, -0.2, 0, 0); put(cx + 1, cy, 0.2, 0, 0);
  } else {
    // crown made of a few overlapping blobs, with a shape per kind
    let rx = r * A, ry = r, blobs = 5;
    if (kind === "raintree" || kind === "jacaranda") { rx = r * A * 1.7; ry = r * 0.8; blobs = 7; }
    if (kind === "cypress") { rx = r * A * 0.45; ry = r * 1.5; blobs = 3; cy = base - r * 1.9; }
    if (kind === "pine") { rx = r * A * 1.3; ry = r * 0.55; blobs = 4; }
    if (kind === "eucalyptus") { rx = r * A * 0.9; ry = r * 1.1; blobs = 6; cy = base - r * 2.1; }
    if (kind === "plane" || kind === "deciduous") { rx = r * A * 1.15; ry = r * 1.05; }
    const centres: [number, number, number, number][] = [];
    for (let b = 0; b < blobs; b++) {
      let bx: number, by: number, br: number;
      if (kind === "pine") { bx = cx + (rnd(b + 30) - 0.5) * rx * 1.2; by = cy - ry * (b * 0.9 - 1.2); br = 0.55 + rnd(b + 40) * 0.3; }
      else { const a = rnd(b + 30) * Math.PI * 2, d = b === 0 ? 0 : 0.35 + rnd(b + 40) * 0.35; bx = cx + Math.cos(a) * rx * d; by = cy + Math.sin(a) * ry * d * 0.8; br = b === 0 ? 0.75 : 0.45 + rnd(b + 50) * 0.3; }
      centres.push([bx, by, rx * br, ry * br]);
    }
    // branches from the top of the trunk out to each blob
    const forkY = cy + ry * 0.55;
    if (layer > 0) for (const [bx, by] of centres) {
      line(cx, forkY, bx, by, layer === 2 ? 2 : 1, false);
      if (layer === 2) for (let k = 0; k < 3; k++) {
        const a = rnd(bx * 3 + k) * Math.PI * 2;
        line(bx, by, bx + Math.cos(a) * rx * 0.35, by + Math.sin(a) * ry * 0.35 - ry * 0.15, 1, false);
      }
    }
    // trunk
    line(cx, base, cx, forkY, trunkW, true);
    // foliage cells
    const x0 = Math.floor(cx - rx * 1.8), x1 = Math.ceil(cx + rx * 1.8), y0 = Math.floor(cy - ry * 2.2), y1 = Math.ceil(cy + ry * 1.4);
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      let best = 9;
      for (const [bx, by, brx, bry] of centres) {
        const dd = ((px - bx) / brx) ** 2 + ((py - by) / bry) ** 2;
        if (dd < best) best = dd;
      }
      const edge = best + (noise(px * 0.45 + seed, py * 0.45) - 0.5) * 0.7;
      if (edge > 1) continue;
      const nx = (px - cx) / (rx * 1.4), ny = (py - cy) / (ry * 1.4);
      // n: when density falls below this, the cell goes bare (edges and gaps first)
      const n = clamp(0.55 * noise(px * 0.6 + seed * 3, py * 0.6) + 0.25 * hash(px, py + seed) + 0.25 * edge);
      put(px, py, nx, ny, n);
    }
  }

  return {
    kind, layer, cx, cy, r, base, phase: rnd(99) * 6.28,
    fi: Int32Array.from(fI), fx: Float32Array.from(fX), fy: Float32Array.from(fY), fn: Float32Array.from(fN), fh: Float32Array.from(fH),
    wi: Int32Array.from(wI), wg: Uint8Array.from(wG), wTrunk: Uint8Array.from(wT),
  };
}
