// A living ASCII city: skyline, water, a park in front, three layers of trees, the
// real sun and moon for the city's time, the season, and live weather.
//
// Every frame each character cell gets a colour and a glyph (on the CPU), then the
// whole grid is drawn by the GPU in one pass (see renderer.ts).

import { createRenderer, GI } from "./renderer";
import { skyAt, sunTimes, tzOffsetMin } from "./astro";
import { CITIES, L_BEACON, L_COLOUR, L_GLOW, L_SPARKLE, M_DARK, M_FAR, M_GOLD, M_MID, M_PAINT, M_STEEL, M_WHITE, makeKit, type City } from "./cities";
import { buildTree, foliage, type Foliage, type RGB, type Tree, type TreeKind } from "./flora";

export { CITIES, type City };
export type Phase = "dawn" | "day" | "dusk" | "night";
export type TimeMode = "live" | Phase;
export type WeatherKind = "clear" | "cloudy" | "rain" | "snow" | "fog" | "storm";
export type WeatherState = { kind: WeatherKind; cloud: number; wind: number; intensity: number; snowDepth: number };
export type SceneInfo = { phase: Phase; season: string; fps: number; ms: number };

// ---------------------------------------------------------------- maths
const RAD = Math.PI / 180;
function hash(x: number, y: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, y: number) {
  let s = 0, a = 0.5;
  for (let i = 0; i < 4; i++) { s += a * vnoise(x, y); x *= 2.03; y *= 2.03; a *= 0.5; }
  return s;
}
const wrapPi = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
function hsv(h: number, s: number, v: number): RGB {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

// ---------------------------------------------------------------- colour by sun height
const ALTS = [-18, -8, -2, 4, 12, 25];
const K = {
  skyT: [[.02, .03, .09], [.06, .07, .2], [.15, .15, .38], [.22, .32, .64], [.2, .5, .92], [.16, .56, 1]] as RGB[],
  skyHdawn: [[.06, .08, .17], [.25, .22, .42], [.95, .55, .5], [1, .78, .6], [.78, .9, 1], [.6, .85, 1]] as RGB[],
  skyHdusk: [[.06, .08, .17], [.3, .18, .38], [1, .45, .25], [1, .66, .38], [.86, .88, .9], [.6, .85, 1]] as RGB[],
  sun: [[1, .45, .2], [1, .45, .2], [1, .5, .25], [1, .75, .45], [1, .92, .78], [1, .97, .88]] as RGB[],
  sil: [[.03, .04, .07], [.06, .06, .12], [.14, .1, .18], [.24, .2, .28], [.33, .37, .45], [.4, .45, .52]] as RGB[],
  light: [.12, .22, .45, .7, .9, 1],
};
function keyC(arr: RGB[], alt: number): RGB {
  if (alt <= ALTS[0]) return arr[0];
  for (let i = 1; i < ALTS.length; i++) if (alt <= ALTS[i]) return mix(arr[i - 1], arr[i], (alt - ALTS[i - 1]) / (ALTS[i] - ALTS[i - 1]));
  return arr[arr.length - 1];
}
function keyN(arr: number[], alt: number): number {
  if (alt <= ALTS[0]) return arr[0];
  for (let i = 1; i < ALTS.length; i++) if (alt <= ALTS[i]) return arr[i - 1] + (arr[i] - arr[i - 1]) * (alt - ALTS[i - 1]) / (ALTS[i] - ALTS[i - 1]);
  return arr[arr.length - 1];
}

// ---------------------------------------------------------------- layout
const BASE = 0.6;          // skyline meets the water
const NEAR = 0.8;          // water meets the park in front
const HF = BASE / 0.74;    // skylines were designed for a base at 0.74
// facade colours for the ordinary buildings, so the skyline reads as a city of
// painted walls rather than one grey mass (and never as the water below it)
const FACADES: RGB[] = [
  [.8, .44, .32], [.88, .74, .5], [.32, .62, .62], [.82, .54, .58], [.46, .54, .76],
  [.88, .66, .3], [.56, .68, .5], [.64, .56, .78], [.92, .86, .74], [.66, .32, .27],
];
const LEVELS: [number, number][] = [[4, 6], [5, 7.5], [6, 9], [8, 12]]; // cell size in CSS px, densest first
const MAX_CELLS = 36000;
const SAT = 1.25;          // colour boost applied to every cell

const g = (c: string) => GI[c];
const RAMP = [...".,:-=+*#%@"].map(g);
const AIR = [...".,:;-"].map(g);
const MAT_G = ["", "+", "=", "#", "X", "%", "#", "#"].map((c) => (c ? g(c) : 0));
const LEAF_G = [..."&%#@*%&"].map(g);
const GRASS_G = [..."',.\";:"].map(g);
const FALL_G = [..."',`."].map(g);
const G = { dot: g("."), star: g("*"), plus: g("+"), at: g("@"), hash: g("#"), tilde: g("~"), dash: g("-"), pipe: g("|"), o: g("o"), eq: g("="), under: g("_"), colon: g(":"), pct: g("%"), slash: g("/"), back: g("\\"), v: g("v"), w: g("w"), caret: g("^"), space: g(" ") };

type Leaf = { x: number; y: number; vx: number; vy: number; ground: number; c: RGB; ph: number };
type Drop = { x: number; y: number; s: number };
type Lamp = { x: number; top: number };
// a V at dawn, a few gulls by day, a murmuration at dusk; seconds for one crossing
type FlockKind = "v" | "day" | "murm";
const FLOCK_DUR: Record<FlockKind, number> = { v: 32, day: 60, murm: 40 };

const PREVIEW_AT: Record<Phase, (s: { rise: number; noon: number; set: number }) => number> = {
  dawn: (s) => s.rise + 12 * 60000,
  day: (s) => s.noon - 2.5 * 3600000,
  dusk: (s) => s.set - 10 * 60000,
  night: (s) => s.set + 4 * 3600000,
};

export function startScene(canvas: HTMLCanvasElement, onInfo?: (i: SceneInfo) => void) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const R = createRenderer(canvas);
  const maskC = document.createElement("canvas");
  const maskX = maskC.getContext("2d", { willReadFrequently: true })!;

  let level = R.kind === "gl" ? 0 : 3;
  let cols = 0, rows = 0, W = 0, H = 0, A = 1, cellA = 1.5, baseRow = 0, nearRow = 0, promH = 2;
  let n = 0;
  let bid = new Uint8Array(0), mat = new Uint8Array(0), win = new Uint8Array(0), lit = new Uint8Array(0), face = new Int8Array(0);
  let rgb = new Float32Array(0), gl = new Uint8Array(0), out = new Uint8Array(0);
  let cloudF = new Float32Array(0), cW = 0, cH = 0, frameNo = 0;
  let trees: Tree[] = [], lamps: Lamp[] = [];
  let leaves: Leaf[] = [], drops: Drop[] = [];
  let cwDev = 1, chDev = 1;
  const ptr = { x: 0, y: 0, fx: 0, fy: 0, on: false, burst: 0 };
  // things the pointer disturbs: tree crowns, the water, birds
  const ruffle = new Map<Tree, { e: number; x: number; y: number }>();
  let ripples: { x: number; y: number; age: number; big: boolean }[] = [], rippleAcc = 0;
  const shyS = new Map<number, { ox: number; oy: number; s: number }>();
  const flocks: { kind: FlockKind; start: number; dur: number }[] = [];
  const nextFlock: Record<FlockKind, number> = { v: 0, day: 0, murm: 0 };
  let city = CITIES[0], cityIndex = 0, tzOff = tzOffsetMin(city.tz, Date.now()), tzCheck = 0;
  let timeMode: TimeMode = "live";
  let weather: WeatherState = { kind: "clear", cloud: 0.2, wind: 8, intensity: 0.6, snowDepth: 0 };
  let flash = 0, nextFlash = 3, bolt: [number, number][] = [];
  let info: SceneInfo = { phase: "day", season: "", fps: 30, ms: 0 };
  let emaMs = 0, slowFor = 0;

  // ---------------------------------------------------------- time travel
  // The scene shows the city at (now + offset). Switching city keeps the clock where
  // it was, then animates the offset back to the city's real time, so the sun runs
  // backwards to a city that is behind and forwards to one that is ahead.
  let offset = 0;
  // where the sun and moon were last drawn, and the correction that eases them from
  // there onto a new city's path (see frame)
  let shown: { sH: number; sA: number; mH: number; mA: number } | null = null;
  let pendingBodies: typeof shown = null;
  let bodyFix: { sH: number; sA: number; mH: number; mA: number; start: number; dur: number } | null = null;
  let tween: { from: number; to: number; start: number; dur: number } | null = null;
  const goTo = (to: number) => {
    if (reduced) { offset = to; tween = null; return; }
    const hours = Math.abs(to - offset) / 3600000;
    tween = { from: offset, to, start: performance.now(), dur: clamp(0.7 + hours * 0.12, 0.8, 3.2) * 1000 };
  };
  const targetFor = (m: TimeMode) => {
    if (m === "live") return 0;
    const now = Date.now();
    return PREVIEW_AT[m](sunTimes(now, city.lat, city.lon, city.tz)) - now;
  };

  // ---------------------------------------------------------- building the city
  function pickKind(mix: [TreeKind, number][], h: number): TreeKind {
    const total = mix.reduce((s, [, w]) => s + w, 0);
    let acc = 0;
    for (const [k, w] of mix) { acc += w / total; if (h <= acc) return k; }
    return mix[mix.length - 1][0];
  }

  function buildCity() {
    if (!cols) return;
    // skyline mask
    maskC.width = cols; maskC.height = rows;
    maskX.clearRect(0, 0, cols, rows);
    const unitX = rows * cellA;
    const half = W / (2 * H);
    const S = clamp(half / 1.0, 0.55, 1) * HF;
    const xs = clamp(half / 1.05, 0.3, 1);
    city.draw(makeKit(maskX, cols, rows, baseRow, unitX, S, xs, hash));
    const d = maskX.getImageData(0, 0, cols, rows).data;
    mat = new Uint8Array(n); win = new Uint8Array(n); lit = new Uint8Array(n); face = new Int8Array(n);
    bid = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (d[i * 4 + 3] < 110) continue;
      mat[i] = Math.min(7, Math.round(d[i * 4] / 32));
      win[i] = d[i * 4 + 1] >= 128 ? 1 : 0;
      bid[i] = Math.round((d[i * 4 + 1] & 127) / 8);
      lit[i] = Math.min(4, Math.round(d[i * 4 + 2] / 63));
    }
    // each building is shaded as a box seen slightly corner-on: a left face and a right face
    for (let y = 0; y < baseRow; y++) {
      let x = 0;
      while (x < cols) {
        const i = y * cols + x;
        if (!mat[i]) { x++; continue; }
        let e = x;
        while (e + 1 < cols && mat[y * cols + e + 1] === mat[i] && bid[y * cols + e + 1] === bid[i]) e++;
        const len = e - x + 1;
        if (len >= 3) for (let k = x; k <= e; k++) face[y * cols + k] = (k - x) / (len - 1) < 0.42 ? -1 : 1;
        x = e + 1;
      }
    }

    // trees in three layers
    const sc = { cols, rows, aspect: cellA, hash, noise: vnoise, gi: GI };
    const seed = cityIndex * 1000 + 7;
    trees = [];
    let k = 0;
    const rnd = () => hash(seed, k++);
    // far shore: a row of small trees along the waterline
    for (let x = rnd() * 4; x < cols; ) {
      const r = rows * (0.016 + rnd() * 0.014);
      if (rnd() > 0.22) trees.push(buildTree(pickKind(city.flora.far, rnd()), 0, x, baseRow, r, seed + k, sc));
      x += r * cellA * (1.6 + rnd() * 1.4);
    }
    // near bank, behind: medium trees along the promenade
    const nNear = 5 + Math.round(cols / 70);
    for (let j = 0; j < nNear; j++) {
      const x = ((j + 0.2 + rnd() * 0.6) / nNear) * cols;
      const r = rows * (0.04 + rnd() * 0.03);
      trees.push(buildTree(pickKind(city.flora.near, rnd()), 1, x, nearRow + promH + Math.round(rows * (0.03 + rnd() * 0.04)), r, seed + 100 + j, sc));
    }
    // foreground: big trees framing the edges, trunks running off the bottom
    const fronts: [number, number][] = [[0.03 + rnd() * 0.06, 0.17], [0.92 + rnd() * 0.05, 0.16], [rnd() < 0.5 ? 0.2 : 0.8, 0.11]];
    fronts.forEach(([fx, fr], j) => {
      const r = rows * (fr + rnd() * 0.03);
      trees.push(buildTree(pickKind(city.flora.front, rnd()), 2, fx * cols, rows + Math.round(r * 0.35), r, seed + 200 + j, sc));
    });
    trees.sort((a, b) => a.layer - b.layer || a.base - b.base);
    // lamps along the promenade
    lamps = [];
    const nL = Math.max(3, Math.round(cols / 55));
    for (let j = 0; j < nL; j++) lamps.push({ x: Math.round(((j + 0.5) / nL) * cols), top: nearRow - Math.round(rows * 0.06) });
    leaves = []; ruffle.clear(); ripples = [];
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    if (!W || !H) return;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    let cw = 0, ch = 0;
    for (;;) {
      [cw, ch] = LEVELS[level];
      cw = Math.max(2, Math.round(cw * dpr)); ch = Math.max(3, Math.round(ch * dpr));
      cols = Math.ceil(canvas.width / cw); rows = Math.ceil(canvas.height / ch);
      if (cols * rows <= MAX_CELLS || level >= LEVELS.length - 1) break;
      level++;
    }
    n = cols * rows; A = W / H; cellA = ch / cw; cwDev = cw; chDev = ch;
    baseRow = Math.round(BASE * rows); nearRow = Math.round(NEAR * rows); promH = Math.max(2, Math.round(rows * 0.03));
    R.setup(cols, rows, cw, ch);
    rgb = new Float32Array(n * 3); gl = new Uint8Array(n); out = new Uint8Array(n * 4);
    cW = Math.ceil(cols / 3) + 2; cH = Math.ceil(baseRow / 3) + 2; cloudF = new Float32Array(cW * cH);
    drops = [];
    buildCity();
  }

  // ---------------------------------------------------------- one frame
  let lastT = 0;
  function frame(t: number) {
    if (!cols || !rows) return;
    const t0 = performance.now();
    const dt = clamp(lastT ? t - lastT : 0.033, 0, 0.1); lastT = t;
    if (tween) {
      const p = clamp((t0 - tween.start) / tween.dur);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      offset = tween.from + (tween.to - tween.from) * e;
      if (p >= 1) tween = null;
    }
    const vnow = Date.now() + offset;
    // how far the pointer moved since the last frame (in cell widths)
    const pOn = ptr.on && !reduced;
    const pdx = ptr.x - ptr.fx, pdy = ptr.y - ptr.fy, pMove = pOn ? Math.hypot(pdx, pdy * cellA) : 0;
    if (t0 - tzCheck > 60000) { tzOff = tzOffsetMin(city.tz, Date.now()); tzCheck = t0; }
    const sk = skyAt(vnow, city.lat, city.lon);
    // Switching city keeps the clock but changes the coordinates, so the new city's
    // sun and moon sit elsewhere at that moment. Start them where they were shown and
    // blend onto the new city's path over the trip, so they never jump.
    if (pendingBodies) {
      const left = tween ? tween.start + tween.dur - t0 : 0;
      bodyFix = {
        sH: wrapPi(pendingBodies.sH - sk.sun.H), sA: pendingBodies.sA - sk.sun.alt,
        mH: wrapPi(pendingBodies.mH - sk.moon.H), mA: pendingBodies.mA - sk.moon.alt,
        start: t0, dur: Math.max(900, left),
      };
      pendingBodies = null;
    }
    let fixK = 0;
    if (bodyFix) {
      const p = clamp((t0 - bodyFix.start) / bodyFix.dur);
      fixK = 1 - p * p * (3 - 2 * p);
      if (p >= 1) bodyFix = null;
    }
    const sun = bodyFix ? { H: wrapPi(sk.sun.H + bodyFix.sH * fixK), alt: sk.sun.alt + bodyFix.sA * fixK } : sk.sun;
    const moon = bodyFix ? { H: wrapPi(sk.moon.H + bodyFix.mH * fixK), alt: sk.moon.alt + bodyFix.mA * fixK } : sk.moon;
    shown = { sH: sun.H, sA: sun.alt, mH: moon.H, mA: moon.alt };
    const alt = sun.alt, morning = sun.H < 0;
    const phase: Phase = alt > 6 ? "day" : alt > -7 ? (morning ? "dawn" : "dusk") : "night";

    // season (day of year, flipped for the southern hemisphere)
    const localMs = vnow + tzOff * 60000, ld = new Date(localMs);
    const doy = Math.floor((localMs - Date.UTC(ld.getUTCFullYear(), 0, 1)) / 86400000);
    const sdoy = city.lat < 0 ? (doy + 182) % 365 : doy;
    const tropical = Math.abs(city.lat) < 26;
    // astronomical seasons: winter from the December solstice (northern calendar)
    const SEASONS: [string, number][] = [["spring", 79], ["summer", 172], ["autumn", 266], ["winter", 355]];
    let season = "", seasonPos = 0;
    if (!tropical) {
      const k = SEASONS.findIndex(([, d], j) => sdoy >= d && sdoy < (SEASONS[j + 1]?.[1] ?? 999));
      const [name, startD] = k >= 0 ? SEASONS[k] : ["winter", 355];
      const nextD = k === -1 ? 79 : k < 3 ? SEASONS[k + 1][1] : 79 + 365;
      const startAdj = k >= 0 ? startD : 355 - 365;
      season = name; seasonPos = (sdoy - startAdj) / (nextD - startAdj);
    }
    const fol: Partial<Record<TreeKind, Foliage>> = {};
    const F = (kind: TreeKind) => (fol[kind] ??= foliage(kind, sdoy, city.flora.shift));

    // palette, then weather
    const wk = weather.kind, wet = wk === "rain" || wk === "storm";
    const cover = clamp(Math.max(weather.cloud, wet ? 0.85 : wk === "snow" ? 0.8 : wk === "fog" ? 0.6 : 0));
    let skyT = keyC(K.skyT, alt), skyH = keyC(morning ? K.skyHdawn : K.skyHdusk, alt);
    const sunC = keyC(K.sun, alt);
    let sil = keyC(K.sil, alt);
    const light = keyN(K.light, alt);
    const night = smooth(0.5, 0.15, light);
    const grey = scale([.56, .58, .62], 0.2 + 0.8 * light);
    const dull = smooth(0.3, 1, cover);   // a few clouds leave the sky blue; only heavy cover greys it
    skyT = mix(skyT, scale(grey, 0.8), dull * 0.75);
    skyH = mix(skyH, grey, dull * 0.7);
    sil = mix(sil, scale(grey, 0.6), dull * 0.25);
    const glowH = smooth(-2, -12, alt) * (0.6 + 0.6 * dull);
    skyH = mix(skyH, [.32, .22, .2], glowH * 0.45);
    const sunVis = 1 - dull * 0.85, starVis = 1 - cover;
    const ss = smooth(-1, 8, alt) * (1 - dull * 0.85);          // how hard the sunlight (and shadows) are
    const lowSun = smooth(25, 3, alt);
    const snowCover = clamp(Math.max(weather.snowDepth * 25, wk === "snow" ? 0.75 : 0));
    const windAmp = clamp(weather.wind / 22, 0.25, 1.6);

    if (wk === "storm") {
      nextFlash -= dt;
      if (nextFlash <= 0) {
        flash = 1; nextFlash = 3 + Math.random() * 7;
        bolt = []; let bx = Math.floor(cols * (0.15 + Math.random() * 0.7)), by = 0;
        const end = Math.floor(rows * (0.3 + Math.random() * 0.2));
        while (by < end) { bolt.push([bx, by]); by++; if (Math.random() < 0.5) bx += Math.random() < 0.5 ? -1 : 1; }
      }
      flash = Math.max(0, flash - dt * 3);
    } else flash = 0;
    const fl = flash > 0 ? flash * (0.6 + 0.4 * Math.sin(t * 60)) : 0;
    skyT = mix(skyT, [.8, .8, 1], fl * 0.5); skyH = mix(skyH, [.85, .85, 1], fl * 0.5);

    // sun and moon on screen
    const toU = (h: number) => 0.5 + (h / Math.PI) * 0.6;
    const toV = (a: number) => BASE - (a / 70) * BASE;
    const su = toU(sun.H), sv = toV(sun.alt), mu = toU(moon.H), mv = toV(moon.alt);
    const moonSide = (sk.el < Math.PI ? 1 : -1) * (city.lat < 0 ? -1 : 1);
    const moonPh = sk.el < Math.PI ? sk.el : 2 * Math.PI - sk.el;
    const sunR = 0.034, moonR = 0.03;
    // high sun: a soft golden disc rather than a white glare; low sun stays orange
    const discC = scale(mix(sunC, [1, .78, .36], 0.4 * (1 - lowSun) + 0.1), 0.9);
    const haloC = mix(sunC, [1, .84, .55], 0.5);

    const localMin = Math.floor(((vnow / 60000) + tzOff) % 60);
    const sparkle = city.id === "paris" && night > 0.5 && localMin < 5;
    const backlit = smooth(18, -1, alt) * (1 - night);
    const litP = 0.06 + 0.52 * smooth(6, -6, alt);
    const fog = wk === "fog" ? 0.6 : 0;
    const mist = morning ? 0.45 * smooth(-8, -1, alt) * smooth(9, 2, alt) : 0;
    const fogC = mix(skyH, grey, 0.5);

    // clouds: a coarse field, refreshed every third frame
    if (frameNo++ % 3 === 0) {
      const th = 0.74 - 0.38 * cover, drift = t * (0.004 + weather.wind * 0.0006);
      for (let cy = 0; cy < cH; cy++) {
        const v = (cy * 3 + 1.5) / rows;
        const fade = smooth(BASE, BASE - 0.3, v);
        for (let cx = 0; cx < cW; cx++) {
          const u = (cx * 3 + 1.5) / cols;
          cloudF[cy * cW + cx] = fade > 0 ? smooth(th, th + 0.2, fbm(u * 2.4 * A * 0.45 - drift, v * 6 + 3)) * fade : 0;
        }
      }
    }
    const dayCloud = mix(mix(skyH, [1, 1, 1], 0.55), sunC, 0.35 * smooth(15, 0, alt) * (1 - night));
    const cloudC = mix(mix(mix(dayCloud, scale(grey, 0.85), dull * 0.7), mix(skyT, [.18, .19, .24], 0.6), night * 0.75), [.9, .9, 1], fl * 0.6);

    // each building gets its own wall colour, greyed a little under cloud
    const facade = (i: number): RGB => {
      const c = FACADES[(bid[i] * 7 + cityIndex * 3 + (mat[i] === M_FAR ? 5 : 0)) % FACADES.length];
      return dull > 0 ? mix(c, [.6, .62, .66], dull * 0.45) : c;
    };
    const set = (i: number, c: RGB, glyph: number) => { const o = i * 3; rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2]; gl[i] = glyph; };
    const air = (c: RGB) => AIR[Math.min(4, Math.floor((0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) * 5))];

    // ---------------- pass 1: sky and skyline
    for (let y = 0; y < baseRow; y++) {
      const v = (y + 0.5) / rows;
      const skyRow = mix(skyH, skyT, Math.pow(smooth(BASE, 0, v), 0.8));
      const fogRow = fog * (0.35 + 0.55 * smooth(0.15, BASE, v));
      for (let x = 0; x < cols; x++) {
        const u = (x + 0.5) / cols, i = y * cols + x;
        let col: RGB, gg = -1;
        const m = mat[i];
        if (m) {
          switch (m) {
            case M_FAR: col = mix(mix(scale(facade(i), 0.3 + 0.7 * light), skyH, 0.42), sil, 0.2 + 0.6 * night); break;
            case M_MID: col = mix(mix(scale(facade(i), 0.3 + 0.7 * light), skyH, 0.1), sil, 0.12 + 0.75 * night); break;
            case M_PAINT: col = mix(scale([.82, .3, .17], 0.25 + 0.75 * light), sil, night * 0.5); break;
            case M_WHITE: col = mix(scale([.94, .93, .88], 0.3 + 0.7 * light), skyH, 0.1); break;
            case M_STEEL: col = mix(mix(scale([.7, .75, .82], 0.25 + 0.75 * light), skyH, 0.25), [.72, .76, .86], night * 0.55); break;
            case M_GOLD: col = mix(scale([.8, .66, .4], 0.25 + 0.75 * light), sil, night * 0.4); break;
            default: col = mix(sil, skyT, 0.1);
          }
          // sunlit face and shadowed face
          const f = face[i];
          let sunFace = false;
          if (f && ss > 0.02) {
            sunFace = su < u ? f < 0 : f > 0;
            col = scale(col, sunFace ? 1 + 0.16 * ss : 1 - 0.5 * ss);
            if (sunFace) col = mix(col, sunC, (m === M_STEEL || m === M_WHITE || m === M_GOLD ? 0.3 : 0.18) * ss * lowSun);
          }
          col = mix(col, sil, backlit * (m <= M_MID ? 0.36 : sunFace ? 0.3 : 0.62));
          gg = MAT_G[m];
          if (win[i] && (x & 1) === 0 && (y & 1) === 1) {
            const hw = hash(x + cityIndex * 977, y);
            const epoch = Math.floor(t / (25 + hw * 50) + hw * 10);
            const on = hash(x * 3 + epoch, y + 7) < litP * (m === M_FAR ? 0.7 : 1);
            if (on && night + (1 - light) * 0.5 > 0.25) { col = mix(col, hw > 0.85 ? [.75, .85, 1] : [1, .8, .45], 0.55 + 0.45 * night); gg = G.hash; }
            else { col = mix(col, light > 0.6 ? skyH : scale(col, 0.6), 0.25); gg = G.dot; }
          }
          const L = lit[i];
          if (L === L_BEACON) { if (Math.sin(t * 3.5 + x * 0.7) > 0.3) { col = mix(col, [1, .15, .1], 0.4 + 0.6 * night); gg = G.star; } }
          else if (L === L_GLOW) col = mix(col, [1, .78, .45], night * 0.8);
          else if (L === L_SPARKLE) {
            col = mix(col, [1, .72, .32], night * 0.85);
            if (sparkle && hash(x + Math.floor(t * 9) * 31, y) > 0.72) { col = [1, 1, 1]; gg = G.star; }
          } else if (L === L_COLOUR) col = mix(col, hsv((t * 0.03 + v * 0.6 + cityIndex * 0.13) % 1, 0.6, 1), night * 0.8);
          if (fogRow > 0) col = mix(col, fogC, clamp(fogRow * (m === M_FAR ? 1.3 : 1)));
        } else {
          col = skyRow;
          const ds = Math.hypot((u - su) * A, v - sv);
          if (sun.alt > -4) col = mix(col, haloC, clamp(Math.exp(-ds * 9) * (0.32 + 0.3 * lowSun) * sunVis));
          const dm = Math.hypot((u - mu) * A, v - mv);
          if (moon.alt > -2) col = mix(col, [.85, .88, 1], clamp(Math.exp(-dm * 11) * 0.3 * night * starVis));
          const h = hash(x, y);
          if (night > 0.05 && starVis > 0.1 && h > 0.994 && dm > 0.08 && v < BASE - 0.04) {
            const tw = 0.55 + 0.45 * Math.sin(t * (1 + h * 4) + h * 99);
            col = mix(col, [1, 1, 1], night * tw * starVis); gg = h > 0.998 ? G.plus : G.star;
          }
          if (sun.alt > -1 && ds < sunR) { col = mix(col, discC, sunVis * (ds < sunR * 0.6 ? 0.95 : 0.75)); gg = ds < sunR * 0.6 ? G.at : G.o; }
          if (moon.alt > -1 && dm < moonR) {
            const lx = ((u - mu) * A) / moonR, ly = (v - mv) / moonR;
            const lz = Math.sqrt(Math.max(0, 1 - lx * lx - ly * ly));
            const isLit = lx * moonSide * Math.sin(moonPh) - lz * Math.cos(moonPh) > 0;
            col = mix(col, isLit ? [.96, .95, .86] : mix(skyT, [.3, .32, .38], 0.4), (0.35 + 0.65 * night) * (1 - cover * 0.8));
            if (isLit) gg = G.at;
          }
          // clouds (bilinear from the coarse field)
          const fx = x / 3, fy = y / 3, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
          const c00 = cloudF[iy * cW + ix], c10 = cloudF[iy * cW + ix + 1], c01 = cloudF[(iy + 1) * cW + ix], c11 = cloudF[(iy + 1) * cW + ix + 1];
          const c = (c00 * (1 - ax) + c10 * ax) * (1 - ay) + (c01 * (1 - ax) + c11 * ax) * ay;
          if (c > 0.01) {
            // clouds are lit from the sun's side
            const shade = 1 + 0.18 * ss * (su < u ? -1 : 1) * (vnoise(x * 0.2, y * 0.3) - 0.3);
            col = mix(col, scale(cloudC, shade), c * 0.9);
            if (c > 0.3) gg = c > 0.7 ? G.at : c > 0.5 ? G.pct : G.plus;
          }
          if (fogRow > 0) col = mix(col, fogC, clamp(fogRow));
        }
        set(i, col, gg >= 0 ? gg : air(col));
      }
    }

    // ---------------- trees
    // a pointer moving through a crown ruffles it; the ruffle dies down over a second or two
    for (const tr of trees) {
      let st = ruffle.get(tr);
      if (pMove > 0.05) {
        const dx = (ptr.x - tr.cx) / (tr.r * cellA * 1.15), dy = (ptr.y - tr.cy) / (tr.r * 1.15);
        if (dx * dx + dy * dy < 1) {
          if (!st) { st = { e: 0, x: 0, y: 0 }; ruffle.set(tr, st); }
          st.e = Math.min(1, st.e + pMove * 0.07); st.x = ptr.x; st.y = ptr.y;
        }
      }
      if (st) { st.e *= Math.exp(-dt * 2); if (st.e < 0.01) ruffle.delete(tr); }
    }
    const bark = (kind: TreeKind): RGB => kind === "eucalyptus" ? [.78, .74, .66] : kind === "palm" ? [.5, .4, .28] : kind === "sakura" ? [.3, .2, .2] : [.3, .23, .17];
    const drawTree = (tr: Tree) => {
      const f = F(tr.kind);
      const tu = tr.cx / cols;
      const sdx = clamp((su - tu) * 3, -1, 1), sdy = clamp(Math.sin(Math.max(alt, 0) * RAD) + 0.2, 0, 1);
      const haze = tr.layer === 0 ? 0.3 : tr.layer === 1 ? 0.08 : 0;
      const fogK = fog * (tr.layer === 0 ? 0.8 : tr.layer === 1 ? 0.45 : 0.15);
      const amb = 0.22 + 0.78 * light;
      const shiftX = tr.layer === 2 ? Math.round(Math.sin(t * 0.7 + tr.phase) * windAmp * 0.9) : 0;
      // wood: trunk always, branches when the crown is thin
      const bc = scale(bark(tr.kind), amb);
      for (let k = 0; k < tr.wi.length; k++) {
        if (!tr.wTrunk[k] && f.dens > 0.8 && f.bloom < 0.5) continue;
        const i = tr.wi[k];
        let c = tr.wTrunk[k] ? scale(bc, 0.8 + 0.3 * ss * (sdx > 0 ? 1 : -1) * ((i % cols) - tr.cx > 0 ? 1 : -1)) : bc;
        if (snowCover > 0 && !tr.wTrunk[k] && hash(i, 3) < snowCover * 0.6) c = scale([.92, .94, .98], amb);
        if (haze) c = mix(c, skyH, haze);
        set(i, c, tr.wg[k]);
      }
      // foliage
      const st = ruffle.get(tr), rr = clamp(tr.r * 0.4, 2.5, 8);   // size of the patch the pointer stirs
      for (let k = 0; k < tr.fi.length; k++) {
        const h = tr.fh[k];
        const blossom = h < f.bloom;
        let i = tr.fi[k], jx = 0;
        let nn = tr.fn[k] + 0.07 * Math.sin(t * 2.2 + h * 40) * windAmp * (tr.layer === 2 ? 1 : 0.4);
        if (st) {
          // near the pointer, leaves flicker in and out and jostle sideways
          const local = st.e * Math.exp(-1.5 * ((((i % cols) - st.x) / (rr * cellA)) ** 2 + ((Math.floor(i / cols) - st.y) / rr) ** 2));
          if (local > 0.03) {
            nn += local * 0.45 * Math.sin(t * 23 + h * 90);
            jx = Math.round(local * 1.8 * Math.sin(t * 19 + h * 50));
          }
        }
        if (!blossom && nn > f.dens) continue;
        const h2 = (h * 7.13) % 1, h3 = (h * 13.7) % 1;
        let c: RGB = blossom ? f.bloomC : h2 < f.turn ? f.autumn[Math.floor(h3 * f.autumn.length)] : scale(f.leaf, 0.85 + 0.3 * h3);
        const fx = tr.fx[k], fy = tr.fy[k];
        const lam = clamp(fx * sdx * 0.9 - fy * 0.7 * sdy + 0.25);
        const shade = (0.72 - 0.22 * Math.max(0, fy)) * (1 - ss) + (0.45 + 0.75 * lam) * ss;
        c = scale(c, shade * amb);
        if (snowCover > 0 && fy < -0.1 && h3 > 1 - snowCover * 0.85) c = scale([.93, .95, 1], amb);
        if (haze) c = mix(c, skyH, haze);
        if (fogK > 0) c = mix(c, fogC, fogK);
        if (shiftX + jx) { const x = (i % cols) + shiftX + jx; if (x < 0 || x >= cols) continue; i += shiftX + jx; }
        set(i, c, blossom ? (h3 < 0.5 ? G.o : G.star) : tr.kind === "palm" ? (fx < 0 ? G.back : G.slash) : LEAF_G[Math.floor(h3 * LEAF_G.length)]);
      }
    };
    for (const tr of trees) if (tr.layer === 0) drawTree(tr);

    // ---------------- pass 2: water, mirroring what is above it
    const glitter = sun.alt > -1 && sunVis > 0.2;
    const waterC: RGB = mix(mix([.03, .07, .16], [.06, .5, .74], light), [.2, .18, .3], 0.35 * smooth(15, 2, alt) * (1 - night));
    const crestC: RGB = mix([.3, .4, .6], [.7, .92, 1], light);
    for (let y = baseRow; y < nearRow; y++) {
      const depth = (y - baseRow) / Math.max(1, nearRow - baseRow);
      const v = (y + 0.5) / rows;
      // its own deep teal by day, navy at night, catching a little of the horizon colour
      let base: RGB = mix(mix(waterC, skyH, (0.22 + 0.3 * lowSun * (1 - night)) * (1 - depth * 0.8)), scale(waterC, 0.62), depth * 0.7);
      if (dull > 0) base = mix(base, scale(grey, 0.75), dull * 0.35);
      const my = 2 * baseRow - y - 1;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const wob = Math.round(Math.sin(y * 0.9 + t * 1.6) * (1 + depth * 2) * windAmp + (vnoise(x * 0.3, y * 0.8 + t) - 0.5) * 2);
        const mx = Math.min(cols - 1, Math.max(0, x + wob));
        let col = base;
        if (my >= 0) {
          // reflections are tinted by the water and broken up by the waves
          const j = (my * cols + mx) * 3;
          col = mix(base, [rgb[j] * 0.7, rgb[j + 1] * 0.86, rgb[j + 2]], 0.46 * (1 - depth * 0.55));
        }
        const u = (x + 0.5) / cols;
        const w = vnoise(u * 34 + t * 0.3, v * 90 - t * 0.9);
        let gg = w > 0.68 ? G.tilde : w > 0.45 ? G.dash : -1;
        if (glitter) {
          const path = Math.exp(-(((u - su) * A) ** 2) / (0.0004 + 0.01 * depth)) * (0.18 + 0.82 * lowSun) * sunVis;
          if (path > 0.05) { const sp = vnoise(u * 80 + t * 2, v * 170 - t); col = mix(col, haloC, path * (0.2 + (sp > 0.6 ? 0.6 : 0))); if (sp > 0.6 && path > 0.3) gg = G.dash; }
        }
        if (w > 0.68) col = mix(col, crestC, w > 0.8 ? 0.22 : 0.1);
        if (wet && hash(x + Math.floor(t * 7) * 13, y) > 0.985) { gg = Math.random() < 0.5 ? G.o : G.dot; col = mix(col, [.8, .85, .95], 0.3); }
        const f2 = Math.max(fog * 0.8, mist * (1 - depth * 0.6));
        if (f2 > 0) col = mix(col, fogC, clamp(f2));
        set(i, col, gg >= 0 ? gg : air(col));
      }
    }

    // ripples where the pointer crosses the water
    if (pOn && ptr.y >= baseRow && ptr.y < nearRow) {
      rippleAcc += pMove;
      if (ptr.burst) { ripples.push({ x: ptr.x, y: ptr.y, age: 0, big: true }); rippleAcc = 0; }
      else if (rippleAcc > 8 && ripples.length < 12) { ripples.push({ x: ptr.x, y: ptr.y, age: 0, big: false }); rippleAcc = 0; }
    }
    for (let j = ripples.length - 1; j >= 0; j--) {
      const rp = ripples[j], life = rp.big ? 2.4 : 1.7;
      rp.age += dt;
      if (rp.age >= life) { ripples.splice(j, 1); continue; }
      const p = rp.age / life, a = Math.pow(1 - p, 1.4) * (rp.big ? 0.6 : 0.42);
      const rx = 1 + rp.age * (rp.big ? 11 : 8), ry = Math.max(0.6, (rx / cellA) * 0.35);  // flattened by perspective
      const rings = rp.big ? 2 : 1;
      for (let y = Math.max(baseRow, Math.floor(rp.y - ry - 1)); y <= Math.min(nearRow - 1, Math.ceil(rp.y + ry + 1)); y++) {
        for (let x = Math.max(0, Math.floor(rp.x - rx - 1)); x <= Math.min(cols - 1, Math.ceil(rp.x + rx + 1)); x++) {
          const ex = (x - rp.x) / rx, ey = (y - rp.y) / ry, nd = Math.hypot(ex, ey);
          const o = (y * cols + x) * 3;
          for (let q = 0; q < rings; q++) {
            const e = Math.abs(nd - (1 - q * 0.45)) * rx;     // distance from this ring, in cells
            if (e < 0.8) {
              const k = a * (1 - e / 0.8) * (q ? 0.6 : 1);
              rgb[o] += (0.9 - rgb[o]) * k; rgb[o + 1] += (0.94 - rgb[o + 1]) * k; rgb[o + 2] += (1 - rgb[o + 2]) * k;
              const hh = hash(x * 3 + Math.floor(t * 6), y);
              gl[y * cols + x] = Math.abs(ex) > 0.93 ? (ex < 0 ? GI["("] : GI[")"]) : hh < 0.5 ? G.dash : hh < 0.8 ? G.tilde : G.dot;
            } else if (!q && nd < 1 && e < 2.2) {
              const k = 1 - a * 0.35; rgb[o] *= k; rgb[o + 1] *= k; rgb[o + 2] *= k;   // a darker trough inside the crest
            }
          }
        }
      }
    }

    // ---------------- on the water: lamp reflections, then the boat. Both are drawn
    // before the park, so the bank, lamps and every tree in front cover them.
    const put = (x: number, y: number, glyph: number, c: RGB, k = 1) => {
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= cols || y >= rows) return;
      const i = y * cols + x, o = i * 3;
      rgb[o] += (c[0] - rgb[o]) * k; rgb[o + 1] += (c[1] - rgb[o + 1]) * k; rgb[o + 2] += (c[2] - rgb[o + 2]) * k; gl[i] = glyph;
    };
    const sprite = (x: number, y: number, art: string[], c: RGB) =>
      art.forEach((line, r) => [...line].forEach((ch, q) => { if (ch !== " ") put(x + q, y + r, GI[ch], c); }));
    const lampOn = night > 0.25 || cover > 0.85 && light < 0.6;
    if (lampOn) for (const lp of lamps) {
      // a lamp's reflection, a broken streak across the water
      for (let y = nearRow - 1; y > baseRow; y--) {
        const fade = (y - baseRow) / (nearRow - baseRow);
        const x = lp.x + Math.round(Math.sin(y * 1.3 + t * 2) * 1.2);
        if (x < 0 || x >= cols || hash(y, Math.floor(t * 4)) < 0.3) continue;
        const o = (y * cols + x) * 3, kk = 0.6 * fade * night;
        rgb[o] += (1 - rgb[o]) * kk; rgb[o + 1] += (0.82 - rgb[o + 1]) * kk; rgb[o + 2] += (0.5 - rgb[o + 2]) * kk; gl[y * cols + x] = G.dash;
      }
    }
    {
      const cyc = 80, p = (t % cyc) / cyc, bx = (p * 1.3 - 0.15) * cols, by = baseRow + Math.round((nearRow - baseRow) * 0.45);
      const hull: RGB = mix([.5, .2, .15], sil, night * 0.7), sailC: RGB = mix([.96, .96, .92], sil, night * 0.75);
      sprite(bx + 4, by - 4, ["|\\", "| \\", "|__\\"], scale(sailC, 0.3 + 0.7 * light + 0.3 * (1 - light) * (1 - night)));
      sprite(bx, by - 1, ["\\_______/"], hull);
      if (night > 0.4) put(bx + 4, by - 5, G.star, [1, .85, .45]);
    }

    // ---------------- pass 3: the park in front
    const stone: RGB = scale([.5, .5, .52], 0.25 + 0.75 * light);
    const nearKinds = city.flora.near.map(([kind]) => kind);
    let litter = 0, litterC: RGB[] = [[.6, .4, .2]];
    for (const kind of nearKinds) { const f = F(kind); if (f.litter > litter) { litter = f.litter; litterC = f.fallC; } }
    const grassBase: RGB = city.flora.ground === "sand" ? [.8, .68, .48]
      : tropical ? [.22, .5, .2]
      : season === "winter" ? [.32, .36, .26] : season === "spring" ? [.35, .6, .25] : season === "summer" ? [.25, .5, .2] : [.36, .44, .22];
    for (let y = nearRow; y < rows; y++) {
      const band = y - nearRow;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        let col: RGB, gg: number;
        if (band < promH) {
          // promenade: a railing, then paving
          if (band === 0) { col = scale(stone, 0.8); gg = x % 7 === 0 ? G.pipe : G.eq; }
          else { col = scale(stone, 0.9 + 0.15 * hash(x >> 1, y)); gg = (x + band) % 4 === 0 ? G.colon : G.under; }
          if (snowCover > 0.2 && band > 0) col = mix(col, [.9, .92, .96], snowCover * 0.7 * (0.25 + 0.75 * light));
        } else {
          const h = hash(x, y), nz = vnoise(x * 0.15, y * 0.3);
          col = scale(grassBase, (0.75 + 0.4 * nz) * (0.22 + 0.78 * light));
          gg = GRASS_G[Math.floor(h * GRASS_G.length)];
          if (litter > 0 && h < litter * 0.45) { col = scale(litterC[Math.floor(hash(y, x) * litterC.length)], 0.22 + 0.78 * light); gg = G.dot; }
          if (snowCover > 0) { const sn = snowCover * (0.75 + 0.35 * nz); if (sn > 0.5) { col = mix(col, scale([.92, .94, 1], 0.25 + 0.75 * light), clamp(sn)); gg = h < 0.2 ? G.dot : G.colon; } }
          if (wet) col = scale(col, 0.85);
        }
        if (fog > 0) col = mix(col, fogC, fog * 0.3);
        set(i, col, gg);
      }
    }
    // shadows of trees and lamps on the ground, cast away from the sun
    if (ss > 0.03) {
      const tanA = Math.tan(Math.max(alt, 4) * RAD);
      const castOne = (cx: number, groundY: number, height: number, rx: number, ry: number, k: number) => {
        const dir = (cx / cols) > su ? 1 : -1;
        const len = clamp(((height / cellA) * 0.45) / tanA, 0, rx * 5) * dir;
        const ccx = cx + len * 0.55, erx = rx + Math.abs(len) * 0.5;
        for (let y = Math.max(nearRow + 1, Math.floor(groundY - ry)); y <= Math.min(rows - 1, Math.ceil(groundY + ry)); y++) {
          for (let x = Math.max(0, Math.floor(ccx - erx)); x <= Math.min(cols - 1, Math.ceil(ccx + erx)); x++) {
            const d = ((x - ccx) / erx) ** 2 + ((y - groundY) / ry) ** 2;
            if (d > 1) continue;
            const o = (y * cols + x) * 3, s = 1 - k * ss * (1 - d * 0.6);
            rgb[o] *= s; rgb[o + 1] *= s; rgb[o + 2] *= s;
          }
        }
      };
      for (const tr of trees) if (tr.layer > 0) {
        const f = F(tr.kind);
        const dens = Math.max(f.dens, f.bloom);
        castOne(tr.cx, Math.min(rows - 2, tr.base - (tr.layer === 2 ? tr.r * 0.5 : 0)), tr.base - tr.cy + tr.r, tr.r * cellA * 1.1, Math.max(1.2, tr.r * (tr.layer === 2 ? 0.3 : 0.22)), 0.3 + 0.42 * dens);
      }
      for (const lp of lamps) castOne(lp.x, nearRow + promH - 1, nearRow - lp.top, 1, 1, 0.3);
    }

    // ---------------- pass 4: near trees, lamps, foreground trees
    for (const tr of trees) if (tr.layer === 1) drawTree(tr);
    for (const lp of lamps) {
      for (let y = lp.top + 1; y < nearRow + 1; y++) set(y * cols + lp.x, scale(stone, 0.6), G.pipe);
      set(lp.top * cols + lp.x, lampOn ? [1, .86, .55] : scale(stone, 0.8), lampOn ? G.at : G.o);
      if (lampOn) {
        const Rr = rows * 0.09, k0 = 0.55 * Math.max(night, 0.4);
        for (let y = Math.max(0, Math.floor(lp.top - Rr * 0.4)); y < Math.min(rows, Math.ceil(nearRow + Rr)); y++) {
          for (let x = Math.max(0, Math.floor(lp.x - Rr * cellA)); x < Math.min(cols, Math.ceil(lp.x + Rr * cellA)); x++) {
            const d = ((x - lp.x) / (Rr * cellA)) ** 2 + ((y - lp.top - Rr * 0.3) / Rr) ** 2;
            if (d >= 1) continue;
            const o = (y * cols + x) * 3, kk = k0 * (1 - d) * (1 - d);
            rgb[o] += (1 - rgb[o]) * kk; rgb[o + 1] += (0.8 - rgb[o + 1]) * kk * 0.9; rgb[o + 2] += (0.5 - rgb[o + 2]) * kk * 0.6;
          }
        }
      }
    }
    for (const tr of trees) if (tr.layer === 2) drawTree(tr);

    // ---------------- things that move
    const birdC = mix(sil, [.05, .05, .08], 0.5);
    const calm = !wet && wk !== "snow";
    // birds near the pointer flap harder and veer up and away, then drift back
    const bird = (id: number, x: number, y: number, ph: number, c: RGB) => {
      let st = shyS.get(id);
      if (!st) { st = { ox: 0, oy: 0, s: 0 }; shyS.set(id, st); }
      let scared = 0;
      if (pOn) {
        const dx = x + st.ox - ptr.x, dy = (y + st.oy - ptr.y) * cellA, d = Math.hypot(dx, dy) || 1, R = 18;
        if (d < R) {
          scared = 1 - d / R;
          st.ox += (dx / d) * scared * 60 * dt;
          st.oy += ((dy / d) * scared * 60 / cellA - scared * 14) * dt;
        }
      }
      if (!scared) { const back = Math.exp(-dt * 0.35); st.ox *= back; st.oy *= back; }
      st.s = Math.max(scared, st.s * Math.exp(-dt * 1.2));
      sprite(x + st.ox - 1, y + st.oy, [Math.sin(ph + st.s * t * 28) > 0 ? "\\v/" : "_v_"], c);
    };

    // birds: each flock flies one whole pass, in from one edge and out the other. The
    // time of day only decides which kind may set off next; a flock already in the air
    // finishes its crossing, and none set off while the clock is travelling.
    const want: FlockKind | null = !calm || tween ? null : phase === "dawn" ? "v" : phase === "day" ? "day" : phase === "dusk" ? "murm" : null;
    if (want && !flocks.some((f) => f.kind === want) && t >= nextFlock[want]) flocks.push({ kind: want, start: t, dur: FLOCK_DUR[want] });
    for (let j = flocks.length - 1; j >= 0; j--) {
      const fk = flocks[j], p = (t - fk.start) / fk.dur;
      if (p >= 1 || p < 0) { nextFlock[fk.kind] = t + 6 + Math.random() * 14; flocks.splice(j, 1); continue; }
      if (fk.kind === "v") {
        const lx = -4 + p * (cols + 30), ly = rows * (0.22 + 0.02 * Math.sin(t * 0.7));
        for (let b = 0; b < 11; b++) { const k = Math.ceil(b / 2), side = b % 2 ? 1 : -1; bird(100 + b, lx - k * 4, ly + side * k * 1.3, t * 9 + b, birdC); }
      } else if (fk.kind === "day") {
        for (let b = 0; b < 5; b++) {
          const bx = -6 - b * 9 + p * (cols + 60), by = rows * (0.14 + 0.08 * b / 5 + 0.03 * Math.sin(t * 0.4 + b * 2));
          bird(200 + b, bx, by, t * 6 + b * 3, mix(birdC, [.95, .95, .95], 0.55));
        }
      } else {
        const fx = cols + 30 - p * (cols + 60), fy = rows * (0.28 + 0.04 * Math.sin(t * 0.3));
        for (let b = 0; b < 22; b++) bird(300 + b, fx + (fbm(b * 1.7, t * 0.15) - 0.5) * 50, fy + (fbm(b * 2.3 + 9, t * 0.15) - 0.5) * 16, t * 10 + b, birdC);
      }
    }
    if (phase === "night" && starVis > 0.4) {
      const cyc = 13, p = (t % cyc) / cyc, sd = Math.floor(t / cyc);
      if (p < 0.12) {
        const x0 = hash(sd, 1) * cols * 0.8 + cols * 0.1, y0 = hash(sd, 2) * rows * 0.25, len = (p / 0.12) * 24;
        for (let j = 0; j < 12; j++) put(x0 + (len - j) * 1.6, y0 + (len - j) * 0.6, j ? G.dash : G.star, [1, 1, .9], 1 - j / 12);
      }
    }

    // falling leaves and petals
    for (const tr of trees) {
      if (tr.layer === 0) continue;
      const f = F(tr.kind);
      if (f.fall < 0.02 || !tr.fi.length) continue;
      const rate = f.fall * tr.fi.length * (tr.layer === 2 ? 0.004 : 0.0025) * (0.6 + windAmp) * (wet ? 1.6 : 1);
      let spawn = rate * dt;
      while (spawn > 0 && leaves.length < 500) {
        if (spawn < 1 && Math.random() > spawn) break;
        spawn -= 1;
        const i = tr.fi[Math.floor(Math.random() * tr.fi.length)];
        leaves.push({ x: i % cols, y: Math.floor(i / cols), vx: (Math.random() - 0.3) * 2 + windAmp * 3, vy: rows * (0.03 + Math.random() * 0.04), ground: Math.min(rows - 1, Math.max(tr.base - 2, nearRow + promH) + Math.random() * 8), c: f.fallC[Math.floor(Math.random() * f.fallC.length)], ph: Math.random() * 6.28 });
      }
    }
    // leaves (or petals, or snow) shaken loose where the pointer ruffles a crown
    for (const [tr, st] of ruffle) {
      if (st.e < 0.05 || !tr.fi.length) continue;
      const f = F(tr.kind);
      const bare = f.dens < 0.12 && f.bloom < 0.1;
      if (bare && snowCover < 0.2) continue;
      const stiff = tr.kind === "palm" || tr.kind === "pine" || tr.kind === "cypress" || tr.kind === "evergreen" ? 0.35 : 1;
      let spawn = st.e * (pMove > 0.05 ? 26 : 4) * stiff * (tr.layer === 0 ? 0.3 : 1) * dt;
      while (spawn > 0 && leaves.length < 500) {
        if (spawn < 1 && Math.random() > spawn) break;
        spawn -= 1;
        let best = tr.fi[0], bd = 1e9;
        for (let q = 0; q < 6; q++) {
          const i = tr.fi[Math.floor(Math.random() * tr.fi.length)];
          const d = ((i % cols) - st.x) ** 2 + ((Math.floor(i / cols) - st.y) * cellA) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
        const c: RGB = bare ? [.93, .95, 1] : Math.random() < f.bloom ? f.bloomC
          : f.turn > 0.3 || f.fall > 0.05 ? f.fallC[Math.floor(Math.random() * f.fallC.length)] : scale(f.leaf, 0.85 + 0.3 * Math.random());
        leaves.push({
          x: best % cols, y: Math.floor(best / cols), vx: (Math.random() - 0.5) * 3 + clamp(pdx / Math.max(dt, 0.01) * 0.04, -3, 3) + windAmp,
          vy: rows * (0.025 + Math.random() * 0.035),
          ground: tr.layer === 0 ? tr.base : Math.min(rows - 1, Math.max(tr.base - 2, nearRow + promH) + Math.random() * 8),
          c, ph: Math.random() * 6.28,
        });
      }
    }
    for (let j = leaves.length - 1; j >= 0; j--) {
      const lf = leaves[j];
      lf.y += lf.vy * dt; lf.x += (lf.vx + Math.sin(t * 2.5 + lf.ph) * 4) * dt;
      if (lf.y >= lf.ground || lf.x < -2 || lf.x > cols + 2) { leaves[j] = leaves[leaves.length - 1]; leaves.pop(); continue; }
      put(lf.x, lf.y, FALL_G[Math.floor((t * 3 + lf.ph) % FALL_G.length)], scale(lf.c, 0.25 + 0.75 * light));
    }

    // rain, snow, lightning
    if (wet || wk === "snow") {
      const snow = wk === "snow";
      const target = Math.floor(n * (snow ? 0.005 : 0.009) * (0.5 + weather.intensity));
      while (drops.length < target) drops.push({ x: Math.random() * cols, y: Math.random() * rows, s: 0.6 + Math.random() * 0.6 });
      if (drops.length > target) drops.length = target;
      const slant = clamp(weather.wind / 40, 0, 0.8);
      const rc: RGB = mix([.62, .7, .85], [.9, .92, 1], light * 0.3);
      for (const d of drops) {
        if (snow) { d.y += d.s * rows * 0.06 * dt; d.x += (Math.sin(t + d.s * 20) * 0.8 + slant * 3) * dt * 3; }
        else { d.y += d.s * rows * 1.1 * dt; d.x += slant * d.s * rows * 0.66 * dt; }
        if (d.y >= rows) { d.y -= rows; d.x = Math.random() * cols; }
        if (d.x >= cols) d.x -= cols;
        if (snow) put(d.x, d.y, d.s > 0.95 ? G.star : G.dot, [1, 1, 1], 0.85);
        else { put(d.x, d.y, slant > 0.2 ? G.slash : G.pipe, rc, 0.55); put(d.x - slant, d.y - 1, slant > 0.2 ? G.slash : G.pipe, rc, 0.3); }
      }
    } else drops.length = 0;
    if (flash > 0.55) for (const [bx, by] of bolt) put(bx, by, [G.back, G.pipe, G.slash][Math.floor(Math.random() * 3)], [.95, .9, 1]);

    // remember where the pointer was, to measure its movement next frame
    ptr.burst = 0; ptr.fx = ptr.x; ptr.fy = ptr.y;

    // ---------------- hand over to the GPU
    for (let i = 0; i < n; i++) {
      const o = i * 3, q = i * 4;
      const r = rgb[o], gg = rgb[o + 1], b = rgb[o + 2], l = 0.3 * r + 0.59 * gg + 0.11 * b;
      out[q] = clamp(l + (r - l) * SAT) * 255; out[q + 1] = clamp(l + (gg - l) * SAT) * 255; out[q + 2] = clamp(l + (b - l) * SAT) * 255; out[q + 3] = gl[i];
    }
    // by day the backdrop is brighter and sharp-edged; at night it stays a soft glow
    const dayK = smooth(0.35, 1, light);
    R.draw(out, 0.42 + 0.3 * dayK * (1 - dull * 0.4), dayK);

    const ms = performance.now() - t0;
    emaMs = emaMs ? emaMs * 0.95 + ms * 0.05 : ms;
    const late = season ? (seasonPos > 0.66 ? "late " : seasonPos < 0.3 ? "early " : "") : "";
    info = { ...info, phase, season: season ? late + season : "", ms: Math.round(emaMs) };
  }

  // ---------------------------------------------------------- loop
  const STEP = 1000 / 30;
  let last = performance.now(), acc = 0, frames = 0, fpsT = last, visible = true, raf = 0, slow = 0;
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    acc += now - last; last = now;
    if (acc < STEP) return;
    acc %= STEP;
    frame(now / 1000);
    frames++;
    if (now - fpsT > 1000) {
      info = { ...info, fps: frames }; frames = 0; fpsT = now; onInfo?.(info);
      // too slow on this device? use bigger cells
      slowFor = emaMs > 24 ? slowFor + 1 : 0;
      if (slowFor >= 3 && level < LEVELS.length - 1) { level++; slowFor = 0; emaMs = 0; resize(); }
    }
  }
  const start = () => { if (!reduced && !raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  const pause = () => { cancelAnimationFrame(raf); raf = 0; };
  const redraw = () => { frame(performance.now() / 1000); onInfo?.(info); };

  const onResize = () => { resize(); if (!raf) redraw(); };
  const onVis = () => (document.hidden ? pause() : start());
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); else pause(); });
  const ro = new ResizeObserver(onResize);
  // pointer, in cells
  const toCell = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ptr.x = ((e.clientX - r.left) / r.width) * (canvas.width / cwDev);
    ptr.y = ((e.clientY - r.top) / r.height) * (canvas.height / chDev);
  };
  const onMove = (e: PointerEvent) => {
    toCell(e);
    if (!ptr.on) { ptr.fx = ptr.x; ptr.fy = ptr.y; ptr.on = true; }
  };
  const onDown = (e: PointerEvent) => { onMove(e); ptr.burst++; };
  const onLeave = () => { ptr.on = false; };
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointercancel", onLeave);
  ro.observe(canvas);
  document.addEventListener("visibilitychange", onVis);
  io.observe(canvas);
  if (reduced) slow = window.setInterval(redraw, 60000);
  resize();
  redraw();
  start();

  return {
    /** The moment the scene is showing (real time plus any preview or travel offset). */
    now: () => Date.now() + offset,
    city: () => city,
    renderer: R.kind,
    setCity(c: City) {
      if (c === city) return;
      const oldOff = tzOff;
      city = c; cityIndex = CITIES.indexOf(c);
      tzOff = tzOffsetMin(city.tz, Date.now()); tzCheck = performance.now();
      offset += (oldOff - tzOff) * 60000;   // keep the clock on the old city's time...
      goTo(targetFor(timeMode));            // ...then travel to the new city's
      if (!reduced && shown) pendingBodies = shown;   // sun and moon start where they were
      buildCity();
      if (!raf) redraw();
    },
    setTime(m: TimeMode) { timeMode = m; goTo(targetFor(m)); if (!raf) redraw(); },
    setWeather(w: WeatherState) { weather = w; if (!raf) redraw(); },
    stop() {
      pause(); io.disconnect(); ro.disconnect(); clearInterval(slow);
      document.removeEventListener("visibilitychange", onVis);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointercancel", onLeave);
      R.dispose();
    },
  };
}

// ---------------------------------------------------------------- weather codes
// WMO weather interpretation codes, as returned by Open-Meteo.
export function describeWeather(code: number): { label: string; kind: WeatherKind; intensity: number } {
  const t: Record<number, [string, WeatherKind, number]> = {
    0: ["clear", "clear", 0], 1: ["mostly clear", "clear", 0], 2: ["partly cloudy", "cloudy", 0], 3: ["overcast", "cloudy", 0],
    45: ["fog", "fog", 0], 48: ["freezing fog", "fog", 0],
    51: ["light drizzle", "rain", 0.2], 53: ["drizzle", "rain", 0.35], 55: ["heavy drizzle", "rain", 0.5],
    56: ["freezing drizzle", "rain", 0.3], 57: ["freezing drizzle", "rain", 0.5],
    61: ["light rain", "rain", 0.4], 63: ["rain", "rain", 0.7], 65: ["heavy rain", "rain", 1],
    66: ["freezing rain", "rain", 0.5], 67: ["freezing rain", "rain", 0.9],
    71: ["light snow", "snow", 0.4], 73: ["snow", "snow", 0.7], 75: ["heavy snow", "snow", 1], 77: ["snow grains", "snow", 0.4],
    80: ["light showers", "rain", 0.5], 81: ["showers", "rain", 0.8], 82: ["heavy showers", "rain", 1],
    85: ["snow showers", "snow", 0.6], 86: ["heavy snow showers", "snow", 1],
    95: ["thunderstorm", "storm", 0.9], 96: ["thunderstorm, hail", "storm", 1], 99: ["thunderstorm, hail", "storm", 1],
  };
  const [label, kind, intensity] = t[code] ?? ["clear", "clear", 0];
  return { label, kind, intensity };
}
