// A city skyline drawn as coloured characters on a canvas, lit by the real sun and
// moon for that city's time, with live weather on top.
//
// How it works: each city's skyline is drawn once (with ordinary canvas paths) into a
// tiny offscreen canvas, one pixel per character cell. The pixel's colour channels
// encode what the cell is: R = material, G = has windows, B = a light (aviation
// beacon, floodlit crown...). Every frame, each cell gets a colour from the sky,
// sun, moon, clouds, buildings or water, a character is chosen for it, and birds,
// boats, planes, rain or snow are drawn over the top. The water mirrors whatever
// was drawn above it.

type RGB = [number, number, number];
export type Phase = "dawn" | "day" | "dusk" | "night";
export type TimeMode = "live" | Phase;
export type WeatherKind = "clear" | "cloudy" | "rain" | "snow" | "fog" | "storm";
export type WeatherState = { kind: WeatherKind; cloud: number; wind: number; intensity: number };
export type SceneInfo = { phase: Phase; fps: number };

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
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
function hsv(h: number, s: number, v: number): RGB {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

// ---------------------------------------------------------------- sun and moon
// Low-precision formulas, good to a fraction of a degree: plenty for a picture.
function eqToHor(ra: number, dec: number, d: number, lat: number, lon: number) {
  const gmst = (280.46061837 + 360.98564736629 * d) * RAD;
  let H = gmst + lon * RAD - ra;
  H = Math.atan2(Math.sin(H), Math.cos(H));
  const la = lat * RAD;
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  return { alt: alt / RAD, H };
}
function sky(ms: number, lat: number, lon: number) {
  const d = ms / 86400000 - 10957.5; // days since J2000
  const g = (357.529 + 0.98560028 * d) * RAD;
  const L = (280.459 + 0.98564736 * d) * RAD + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const sun = eqToHor(Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), Math.asin(Math.sin(e) * Math.sin(L)), d, lat, lon);
  const ML = (218.316 + 13.176396 * d) * RAD, MM = (134.963 + 13.064993 * d) * RAD, MF = (93.272 + 13.22935 * d) * RAD;
  const l = ML + 6.289 * RAD * Math.sin(MM), b = 5.128 * RAD * Math.sin(MF);
  const moon = eqToHor(
    Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)),
    Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)), d, lat, lon);
  const el = (((l - L) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); // 0 new, pi full
  return { sun, moon, el };
}

// ---------------------------------------------------------------- colour by sun height
// Keyframes by the sun's altitude in degrees: deep night, blue hour, sunrise/sunset,
// golden hour, morning/afternoon, full day.
const ALTS = [-18, -8, -2, 4, 12, 25];
const K = {
  skyT: [[.02, .03, .09], [.06, .07, .2], [.15, .15, .38], [.22, .3, .6], [.22, .42, .82], [.2, .45, .86]] as RGB[],
  skyHdawn: [[.06, .08, .17], [.25, .22, .42], [.95, .55, .5], [1, .78, .6], [.8, .86, .92], [.68, .84, .95]] as RGB[],
  skyHdusk: [[.06, .08, .17], [.3, .18, .38], [1, .45, .25], [1, .66, .38], [.85, .84, .8], [.68, .84, .95]] as RGB[],
  sun: [[1, .45, .2], [1, .45, .2], [1, .5, .25], [1, .75, .45], [1, .92, .78], [1, .97, .88]] as RGB[],
  sil: [[.03, .04, .07], [.06, .06, .12], [.14, .1, .18], [.24, .2, .28], [.33, .37, .45], [.4, .45, .52]] as RGB[],
  light: [.12, .22, .45, .7, .9, 1],
};
function key<T extends RGB | number>(arr: T[], alt: number): T {
  if (alt <= ALTS[0]) return arr[0];
  for (let i = 1; i < ALTS.length; i++) if (alt <= ALTS[i]) {
    const t = (alt - ALTS[i - 1]) / (ALTS[i] - ALTS[i - 1]);
    const a = arr[i - 1], b = arr[i];
    return (typeof a === "number" ? a + ((b as number) - a) * t : mix(a as RGB, b as RGB, t)) as T;
  }
  return arr[arr.length - 1];
}

// ---------------------------------------------------------------- skyline drawing kit
// Materials (R channel / 32) and lights (B channel / 63).
const M_FAR = 1, M_MID = 2, M_DARK = 3, M_PAINT = 4, M_WHITE = 5, M_STEEL = 6, M_GOLD = 7;
const L_BEACON = 1, L_GLOW = 2, L_SPARKLE = 3, L_COLOUR = 4;
type Style = string;
const st = (mat: number, win = false, light = 0): Style => `rgb(${mat * 32},${win ? 255 : 0},${light * 63})`;

export type Kit = {
  at(x: number): void;
  box(x: number, w: number, h: number, s: Style, h0?: number): void;
  poly(pts: [number, number][], s: Style): void;
  ell(x: number, h: number, rx: number, ry: number, s: Style): void;
  line(x0: number, h0: number, x1: number, h1: number, thick: number, s: Style): void;
  ring(x: number, h: number, r: number, thick: number, s: Style): void;
  light(x: number, h: number, code: number): void;
  cut(draw: () => void): void;
  fill(mat: number, minH: number, maxH: number, seed: number, o?: { center?: number; offset?: number; wMin?: number; wMax?: number }): void;
};

function makeKit(c: CanvasRenderingContext2D, cols: number, rows: number, baseRow: number, unitX: number, S: number, xs: number): Kit {
  const cx = cols / 2;
  let ax = 0;
  const X = (x: number) => cx + ax * xs * unitX + x * S * unitX;
  const Y = (h: number) => baseRow - h * S * rows;
  const Wd = (w: number) => Math.max(1, w * S * unitX);
  return {
    at(x) { ax = x; },
    box(x, w, h, s, h0 = 0) {
      const ww = Wd(w), top = Y(h), bot = Y(h0);
      c.fillStyle = s; c.fillRect(Math.round(X(x) - ww / 2), Math.round(top), Math.round(ww), Math.max(1, Math.round(bot - top)));
    },
    poly(pts, s) {
      c.fillStyle = s; c.beginPath();
      pts.forEach(([x, h], i) => (i ? c.lineTo(X(x), Y(h)) : c.moveTo(X(x), Y(h))));
      c.closePath(); c.fill();
    },
    ell(x, h, rx, ry, s) {
      c.fillStyle = s; c.beginPath();
      c.ellipse(X(x), Y(h), Math.max(0.6, rx * S * unitX), Math.max(0.6, ry * S * rows), 0, 0, Math.PI * 2); c.fill();
    },
    line(x0, h0, x1, h1, thick, s) {
      c.strokeStyle = s; c.lineWidth = Wd(thick); c.beginPath(); c.moveTo(X(x0), Y(h0)); c.lineTo(X(x1), Y(h1)); c.stroke();
    },
    ring(x, h, r, thick, s) {
      c.strokeStyle = s; c.lineWidth = Wd(thick); c.beginPath();
      c.ellipse(X(x), Y(h), r * S * unitX, r * S * rows, 0, 0, Math.PI * 2); c.stroke();
    },
    light(x, h, code) {
      c.fillStyle = st(M_DARK, false, code); c.fillRect(Math.round(X(x) - 0.5), Math.round(Y(h)), 1, 1);
    },
    cut(draw) { c.globalCompositeOperation = "destination-out"; draw(); c.globalCompositeOperation = "source-over"; },
    fill(mat, minH, maxH, seed, o = {}) {
      const { center = 0, offset = 0, wMin = 0.03, wMax = 0.08 } = o;
      let px = 0, i = 0;
      const r = () => hash(seed, i++);
      while (px < cols) {
        const w = Math.max(2, Math.round((wMin + (wMax - wMin) * r()) * S * unitX));
        const xu = (px + w / 2 - cx) / unitX / xs - offset; // position in landmark units
        const k = center ? 0.35 + 0.65 * Math.exp(-((xu / center) ** 2)) : 1;
        const h = (minH + (maxH - minH) * r()) * k;
        const top = Math.round(Y(h));
        c.fillStyle = st(mat, true); c.fillRect(px, top, w, baseRow - top);
        const roll = r();
        if (roll > 0.75 && w > 3) { const sw = Math.max(1, Math.round(w * 0.55)); const sh = Math.round(h * 0.12 * S * rows) + 1; c.fillRect(px + Math.round((w - sw) / 2), top - sh, sw, sh); }
        else if (roll < 0.12 && mat === M_MID && h > maxH * 0.6) {
          const ant = Math.round(0.05 * S * rows) + 1;
          c.fillStyle = st(mat); c.fillRect(px + Math.floor(w / 2), top - ant, 1, ant);
          c.fillStyle = st(mat, false, L_BEACON); c.fillRect(px + Math.floor(w / 2), top - ant, 1, 1);
        }
        px += w + (r() < 0.3 ? 1 : 0);
      }
    },
  };
}

// ---------------------------------------------------------------- cities
export type City = { id: string; name: string; short: string; lat: number; lon: number; tz: string; draw: (k: Kit) => void };

const steps = (k: Kit, x: number, tiers: [number, number][], s: Style) => {
  let h0 = 0;
  for (const [w, h] of tiers) { k.box(x, w, h, s, h0 ? h0 - 0.002 : 0); h0 = h; }
};

export const CITIES: City[] = [
  {
    id: "kl", name: "Kuala Lumpur", short: "KL", lat: 3.139, lon: 101.687, tz: "Asia/Kuala_Lumpur",
    draw(k) {
      k.fill(M_FAR, 0.06, 0.16, 11);
      k.fill(M_MID, 0.05, 0.2, 12, { center: 0.9 });
      // Merdeka 118
      k.at(0.86);
      k.poly([[-0.045, 0], [0.045, 0], [0.034, 0.36], [0.02, 0.5], [0.006, 0.58], [-0.006, 0.58], [-0.02, 0.5], [-0.034, 0.36]], st(M_STEEL, true));
      k.line(0, 0.57, 0, 0.74, 0.005, st(M_STEEL)); k.light(0, 0.74, L_BEACON);
      // Petronas Twin Towers and their skybridge
      k.at(0);
      for (const x of [-0.09, 0.09]) {
        steps(k, x, [[0.07, 0.38], [0.058, 0.43], [0.046, 0.47], [0.034, 0.5], [0.022, 0.53], [0.012, 0.56]], st(M_STEEL, true));
        k.line(x, 0.56, x, 0.66, 0.004, st(M_STEEL)); k.light(x, 0.66, L_BEACON);
      }
      k.box(0, 0.12, 0.25, st(M_STEEL), 0.232);
      k.line(-0.03, 0.232, -0.06, 0.16, 0.004, st(M_STEEL)); k.line(0.03, 0.232, 0.06, 0.16, 0.004, st(M_STEEL));
      // KL Tower
      k.at(0.5);
      k.box(0, 0.022, 0.4, st(M_DARK));
      k.ell(0, 0.43, 0.042, 0.022, st(M_DARK, false, L_GLOW));
      k.box(0, 0.03, 0.47, st(M_DARK), 0.445);
      k.line(0, 0.47, 0, 0.6, 0.005, st(M_DARK)); k.light(0, 0.6, L_BEACON);
    },
  },
  {
    id: "tokyo", name: "Tokyo", short: "TYO", lat: 35.676, lon: 139.65, tz: "Asia/Tokyo",
    draw(k) {
      // Mount Fuji, far behind
      k.at(0.78);
      k.poly([[-0.55, 0], [-0.12, 0.21], [-0.05, 0.245], [0.05, 0.245], [0.12, 0.21], [0.55, 0]], st(M_MID));
      k.poly([[-0.12, 0.21], [-0.05, 0.245], [0.05, 0.245], [0.12, 0.21], [0.08, 0.18], [0.04, 0.2], [0, 0.175], [-0.045, 0.2], [-0.08, 0.185]], st(M_WHITE));
      k.fill(M_FAR, 0.05, 0.14, 21);
      k.fill(M_MID, 0.04, 0.17, 22, { center: 1.2 });
      // Tokyo Tower
      k.at(-0.38);
      k.poly([[-0.078, 0], [0.078, 0], [0.012, 0.4], [-0.012, 0.4]], st(M_PAINT, false, L_GLOW));
      k.cut(() => k.ell(0, 0, 0.045, 0.06, st(M_PAINT)));
      k.box(0, 0.056, 0.215, st(M_WHITE, false, L_GLOW), 0.195);
      k.box(0, 0.03, 0.335, st(M_WHITE, false, L_GLOW), 0.32);
      k.line(0, 0.4, 0, 0.5, 0.005, st(M_PAINT, false, L_GLOW)); k.light(0, 0.5, L_BEACON);
      // Tokyo Skytree
      k.at(0.32);
      k.poly([[-0.034, 0], [0.034, 0], [0.012, 0.6], [-0.012, 0.6]], st(M_STEEL, false, L_COLOUR));
      k.ell(0, 0.37, 0.032, 0.014, st(M_STEEL, false, L_COLOUR));
      k.ell(0, 0.47, 0.024, 0.01, st(M_STEEL, false, L_COLOUR));
      k.line(0, 0.6, 0, 0.77, 0.005, st(M_STEEL)); k.light(0, 0.77, L_BEACON);
    },
  },
  {
    id: "sydney", name: "Sydney", short: "SYD", lat: -33.857, lon: 151.215, tz: "Australia/Sydney",
    draw(k) {
      k.fill(M_FAR, 0.04, 0.1, 31);
      k.fill(M_MID, 0.04, 0.24, 32, { center: 0.45, offset: 0.1 });
      // Opera House
      k.at(-0.42);
      k.box(0, 0.38, 0.03, st(M_DARK));
      const sail = (x: number, w: number, h: number) =>
        k.poly([[x, 0.03], [x + w * 0.12, 0.03 + h * 0.7], [x + w * 0.22, 0.03 + h], [x + w * 0.55, 0.03 + h * 0.75], [x + w, 0.03]], st(M_WHITE, false, L_GLOW));
      sail(-0.17, 0.11, 0.1); sail(-0.1, 0.13, 0.135); sail(-0.02, 0.15, 0.16);
      sail(0.07, 0.08, 0.07); sail(0.11, 0.09, 0.09);
      // Harbour Bridge
      k.at(0.42);
      const span = 0.62, top = 0.2, deck = 0.065;
      const arch = (x: number) => 0.015 + (top - 0.015) * (1 - (2 * x / span) ** 2);
      for (let i = 0; i < 24; i++) {
        const x0 = -span / 2 + (span * i) / 24, x1 = -span / 2 + (span * (i + 1)) / 24;
        k.line(x0, arch(x0), x1, arch(x1), 0.012, st(M_DARK));
        k.line(x0, arch(x0) - 0.02, x1, arch(x1) - 0.02, 0.005, st(M_DARK));
      }
      for (let x = -span / 2 + 0.04; x < span / 2 - 0.03; x += 0.04) if (arch(x) > deck) k.line(x, arch(x), x, deck, 0.003, st(M_DARK));
      k.box(0, span + 0.3, deck + 0.008, st(M_DARK), deck - 0.008);
      for (const x of [-span / 2 - 0.02, span / 2 + 0.02]) k.box(x, 0.04, 0.13, st(M_GOLD));
    },
  },
  {
    id: "dubai", name: "Dubai", short: "DXB", lat: 25.204, lon: 55.27, tz: "Asia/Dubai",
    draw(k) {
      k.fill(M_FAR, 0.05, 0.12, 41);
      k.fill(M_MID, 0.06, 0.27, 42, { center: 0.9 });
      // Burj Al Arab
      k.at(-0.62);
      k.poly([[-0.04, 0], [0.065, 0], [0.05, 0.12], [0.025, 0.22], [-0.025, 0.29], [-0.04, 0.29]], st(M_WHITE, false, L_COLOUR));
      k.box(0.065, 0.035, 0.205, st(M_WHITE), 0.195);
      // Burj Khalifa
      k.at(0.04);
      steps(k, 0, [[0.085, 0.18], [0.07, 0.3], [0.058, 0.42], [0.046, 0.52], [0.034, 0.6], [0.024, 0.67], [0.015, 0.72], [0.009, 0.77]], st(M_STEEL, true));
      k.line(0, 0.77, 0, 0.87, 0.004, st(M_STEEL)); k.light(0, 0.87, L_BEACON);
      // Dubai Frame
      k.at(0.62);
      k.box(-0.055, 0.022, 0.26, st(M_GOLD, false, L_GLOW)); k.box(0.055, 0.022, 0.26, st(M_GOLD, false, L_GLOW));
      k.box(0, 0.132, 0.26, st(M_GOLD, false, L_GLOW), 0.235);
    },
  },
  {
    id: "london", name: "London", short: "LDN", lat: 51.507, lon: -0.128, tz: "Europe/London",
    draw(k) {
      k.fill(M_FAR, 0.04, 0.11, 51);
      k.fill(M_MID, 0.04, 0.15, 52);
      // Palace of Westminster and the Elizabeth Tower
      k.at(-0.6);
      k.box(0.13, 0.24, 0.09, st(M_GOLD, true));
      for (let x = 0.03; x < 0.25; x += 0.035) k.box(x, 0.008, 0.12, st(M_GOLD));
      k.box(0.22, 0.04, 0.17, st(M_GOLD, true));
      k.box(0, 0.042, 0.3, st(M_GOLD, true));
      k.box(0, 0.036, 0.29, st(M_WHITE, false, L_GLOW), 0.25);
      k.box(0, 0.03, 0.325, st(M_GOLD), 0.3);
      k.poly([[-0.022, 0.325], [0.022, 0.325], [0, 0.41]], st(M_DARK));
      // London Eye
      k.at(-0.08);
      k.ring(0, 0.2, 0.17, 0.006, st(M_WHITE, false, L_COLOUR));
      for (let a = 0; a < 16; a++) {
        const th = (a / 16) * Math.PI * 2;
        k.line(0, 0.2, Math.cos(th) * 0.17, 0.2 + Math.sin(th) * 0.17 * 1, 0.002, st(M_WHITE));
        k.box(Math.cos(th) * 0.175, 0.012, 0.2 + Math.sin(th) * 0.175 + 0.006, st(M_WHITE, false, L_COLOUR), 0.2 + Math.sin(th) * 0.175 - 0.006);
      }
      k.line(0, 0.2, -0.06, 0, 0.007, st(M_WHITE)); k.line(0, 0.2, 0.05, 0, 0.007, st(M_WHITE));
      // The Shard and the Gherkin
      k.at(0.42);
      k.poly([[-0.05, 0], [0.05, 0], [0.005, 0.48], [-0.004, 0.5]], st(M_STEEL, true)); k.light(0, 0.5, L_BEACON);
      k.at(0.7);
      k.ell(0, 0.11, 0.034, 0.115, st(M_STEEL, true)); k.box(0, 0.068, 0.11, st(M_STEEL, true));
    },
  },
  {
    id: "paris", name: "Paris", short: "PAR", lat: 48.857, lon: 2.352, tz: "Europe/Paris",
    draw(k) {
      // Montmartre and the Sacré-Cœur
      k.at(0.72);
      k.poly([[-0.4, 0], [-0.16, 0.06], [0.14, 0.07], [0.4, 0]], st(M_FAR));
      k.box(0, 0.09, 0.1, st(M_WHITE, false, L_GLOW), 0.06);
      k.ell(0, 0.12, 0.026, 0.035, st(M_WHITE, false, L_GLOW));
      k.ell(-0.035, 0.105, 0.012, 0.02, st(M_WHITE, false, L_GLOW)); k.ell(0.035, 0.105, 0.012, 0.02, st(M_WHITE, false, L_GLOW));
      k.line(0, 0.15, 0, 0.18, 0.004, st(M_WHITE));
      k.fill(M_FAR, 0.03, 0.07, 61);
      k.fill(M_MID, 0.04, 0.075, 62, { wMin: 0.05, wMax: 0.12 });
      // Eiffel Tower
      k.at(-0.12);
      const e = st(M_DARK, false, L_SPARKLE);
      k.poly([[-0.13, 0], [-0.07, 0.08], [-0.035, 0.15], [-0.022, 0.28], [-0.008, 0.44], [0, 0.5], [0.008, 0.44], [0.022, 0.28], [0.035, 0.15], [0.07, 0.08], [0.13, 0]], e);
      k.cut(() => k.ell(0, 0, 0.075, 0.1, e));
      k.box(0, 0.105, 0.162, e, 0.145); k.box(0, 0.056, 0.29, e, 0.275);
      k.line(0, 0.5, 0, 0.56, 0.004, e); k.light(0, 0.56, L_BEACON);
    },
  },
  {
    id: "nyc", name: "New York", short: "NYC", lat: 40.713, lon: -74.006, tz: "America/New_York",
    draw(k) {
      k.fill(M_FAR, 0.08, 0.2, 71);
      k.fill(M_MID, 0.07, 0.28, 72, { center: 1.3 });
      // Empire State Building
      k.at(-0.28);
      steps(k, 0, [[0.09, 0.3], [0.07, 0.36], [0.05, 0.4]], st(M_DARK, true));
      steps(k, 0, [[0.03, 0.44], [0.018, 0.47]], st(M_DARK, false, L_COLOUR));
      k.line(0, 0.47, 0, 0.55, 0.005, st(M_DARK)); k.light(0, 0.55, L_BEACON);
      // Chrysler Building
      k.at(0.02);
      k.box(0, 0.05, 0.33, st(M_DARK, true));
      k.ell(0, 0.34, 0.024, 0.03, st(M_STEEL, false, L_GLOW)); k.ell(0, 0.37, 0.016, 0.03, st(M_STEEL, false, L_GLOW)); k.ell(0, 0.395, 0.009, 0.025, st(M_STEEL, false, L_GLOW));
      k.line(0, 0.4, 0, 0.46, 0.003, st(M_STEEL));
      // One World Trade Center
      k.at(0.58);
      k.poly([[-0.045, 0], [0.045, 0], [0.022, 0.5], [-0.022, 0.5]], st(M_STEEL, true));
      k.line(0, 0.5, 0, 0.63, 0.004, st(M_STEEL)); k.light(0, 0.63, L_BEACON);
    },
  },
  {
    id: "sf", name: "San Francisco", short: "SF", lat: 37.775, lon: -122.419, tz: "America/Los_Angeles",
    draw(k) {
      k.at(0);
      k.poly([[-1.6, 0], [-1.2, 0.07], [-0.9, 0.11], [-0.7, 0.06], [-0.4, 0.04], [0, 0.03], [0.6, 0.08], [1.0, 0.05], [1.6, 0.09], [1.6, 0]], st(M_FAR));
      k.fill(M_FAR, 0.04, 0.1, 81, { center: 0.6, offset: 0.4 });
      k.fill(M_MID, 0.04, 0.2, 82, { center: 0.35, offset: 0.5 });
      // Golden Gate Bridge
      k.at(-0.55);
      const p = st(M_PAINT, true), deck = 0.06, t1 = -0.3, t2 = 0.22, tt = 0.3;
      k.box(-0.08, 1.1, deck + 0.006, st(M_PAINT), deck - 0.008);
      const cable = (x: number) => {
        if (x < t1) return deck + (tt - deck) * ((x + 0.63) / (t1 + 0.63)) ** 1.6;
        if (x > t2) return deck + (tt - deck) * ((0.55 - x) / (0.55 - t2)) ** 1.6;
        const m = (t1 + t2) / 2, half = (t2 - t1) / 2;
        return deck + 0.025 + (tt - deck - 0.025) * ((x - m) / half) ** 2;
      };
      for (let x = -0.63; x < 0.55; x += 0.02) k.line(x, cable(x), x + 0.02, cable(x + 0.02), 0.004, st(M_PAINT));
      for (let x = -0.58; x < 0.52; x += 0.06) if (Math.abs(x - t1) > 0.02 && Math.abs(x - t2) > 0.02) k.line(x, cable(x), x, deck, 0.001, st(M_PAINT));
      for (const x of [t1, t2]) {
        k.box(x, 0.024, tt + 0.02, p);
        k.box(x, 0.034, tt - 0.04, st(M_PAINT), tt - 0.05); k.box(x, 0.034, tt - 0.13, st(M_PAINT), tt - 0.14);
        k.light(x, tt + 0.02, L_BEACON);
      }
      // Transamerica Pyramid and Salesforce Tower
      k.at(0.4);
      k.poly([[-0.036, 0], [0.036, 0], [0.005, 0.38], [-0.005, 0.38]], st(M_WHITE, true));
      k.line(0, 0.38, 0, 0.45, 0.003, st(M_WHITE)); k.light(0, 0.45, L_BEACON);
      k.at(0.64);
      k.box(0, 0.056, 0.34, st(M_STEEL, true)); k.ell(0, 0.34, 0.028, 0.03, st(M_STEEL, false, L_COLOUR));
    },
  },
];

// ---------------------------------------------------------------- the scene
const BASE = 0.74;           // skyline sits on the water here
const RAMP = ".,:-=+*#%@";
const PREVIEW: Record<Phase, { alt: number; H: number }> = {
  dawn: { alt: 1.5, H: -1.6 }, day: { alt: 52, H: -0.45 }, dusk: { alt: 0.5, H: 1.62 }, night: { alt: -35, H: 2.8 },
};
const MAT_GLYPH = ["", "+", "=", "#", "X", "%", "#", "#"];
const AIR = ".,:;-"; // light characters for sky and water, so the skyline reads as solid

type Drop = { x: number; y: number; s: number };

export function startCityScene(canvas: HTMLCanvasElement, onInfo?: (i: SceneInfo) => void) {
  const ctx = canvas.getContext("2d")!;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wash = document.createElement("canvas"), washX = wash.getContext("2d")!;
  const maskC = document.createElement("canvas"), maskX = maskC.getContext("2d", { willReadFrequently: true })!;
  let washData: ImageData;
  let CW = 8, CH = 12, cols = 0, rows = 0, W = 0, H = 0, A = 1, baseRow = 0;
  let mat = new Uint8Array(0), win = new Uint8Array(0), lit = new Uint8Array(0);
  let rgb = new Float32Array(0);
  let glyphs: string[] = [];
  let city = CITIES[0], cityIndex = 0;
  let timeMode: TimeMode = "live";
  let weather: WeatherState = { kind: "clear", cloud: 0.2, wind: 8, intensity: 0.6 };
  let drops: Drop[] = [];
  let flash = 0, nextFlash = 3, bolt: [number, number][] = [];
  let info: SceneInfo = { phase: "day", fps: 30 };

  function buildMask() {
    if (!cols) return;
    maskC.width = cols; maskC.height = rows;
    maskX.clearRect(0, 0, cols, rows);
    const unitX = (rows * CH) / CW;
    const half = W / (2 * H);
    const S = clamp(half / 1.0, 0.55, 1);
    const xs = clamp(half / 1.05, 0.3, 1);
    city.draw(makeKit(maskX, cols, rows, baseRow, unitX, S, xs));
    const d = maskX.getImageData(0, 0, cols, rows).data;
    mat = new Uint8Array(cols * rows); win = new Uint8Array(cols * rows); lit = new Uint8Array(cols * rows);
    for (let i = 0; i < cols * rows; i++) {
      if (d[i * 4 + 3] < 110) continue;
      mat[i] = Math.min(7, Math.round(d[i * 4] / 32));
      win[i] = d[i * 4 + 1] > 127 ? 1 : 0;
      lit[i] = Math.min(4, Math.round(d[i * 4 + 2] / 63));
    }
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    if (!W || !H) return;
    CW = W < 600 ? 6 : 8; CH = W < 600 ? 9 : 12;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cols = Math.ceil(W / CW); rows = Math.ceil(H / CH); A = W / H;
    baseRow = Math.round(BASE * rows);
    ctx.font = `bold ${CH - 1}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.textBaseline = "top";
    wash.width = cols; wash.height = rows;
    washData = washX.createImageData(cols, rows);
    rgb = new Float32Array(cols * rows * 3);
    glyphs = new Array(cols * rows);
    drops = [];
    buildMask();
  }

  // ------------------------------------------------------------ one frame
  let lastT = 0;
  function frame(t: number) {
    if (!cols || !rows) return;
    const dt = Math.min(0.1, lastT ? t - lastT : 0.033); lastT = t;
    const now = Date.now();
    const s = sky(now, city.lat, city.lon);
    let sun = s.sun, moon = s.moon;
    if (timeMode !== "live") {
      sun = PREVIEW[timeMode];
      if (timeMode === "night" && moon.alt < 15) moon = { alt: 38, H: 0.7 };
    }
    const morning = sun.H < 0;
    const alt = sun.alt;
    const phase: Phase = alt > 6 ? "day" : alt > -7 ? (morning ? "dawn" : "dusk") : "night";

    // palette, then weather on top of it
    const wk = weather.kind;
    const wet = wk === "rain" || wk === "storm";
    const cover = clamp(Math.max(weather.cloud, wet ? 0.85 : wk === "snow" ? 0.8 : wk === "fog" ? 0.6 : 0));
    let skyT = key(K.skyT, alt), skyH = key(morning ? K.skyHdawn : K.skyHdusk, alt);
    const sunC = key(K.sun, alt);
    let sil = key(K.sil, alt);
    const light = key(K.light, alt);
    const night = smooth(0.5, 0.15, light);
    const grey = scale([.56, .58, .62], 0.2 + 0.8 * light);
    skyT = mix(skyT, scale(grey, 0.8), cover * 0.75);
    skyH = mix(skyH, grey, cover * 0.7);
    sil = mix(sil, scale(grey, 0.6), cover * 0.25);
    const sunVis = 1 - cover * 0.85, starVis = 1 - cover;
    // city lights glow on the haze along the horizon after dark (more under cloud)
    const glow = smooth(-2, -12, alt) * (0.6 + 0.6 * cover);
    skyH = mix(skyH, [.32, .22, .2], glow * 0.45);

    // lightning
    if (wk === "storm") {
      nextFlash -= dt;
      if (nextFlash <= 0) {
        flash = 1; nextFlash = 3 + Math.random() * 7;
        bolt = []; let bx = Math.floor(cols * (0.15 + Math.random() * 0.7)), by = 0;
        const end = Math.floor(rows * (0.35 + Math.random() * 0.25));
        while (by < end) { bolt.push([bx, by]); by++; if (Math.random() < 0.5) bx += Math.random() < 0.5 ? -1 : 1; }
      }
      flash = Math.max(0, flash - dt * 3);
    } else flash = 0;
    const fl = flash > 0 ? flash * (0.6 + 0.4 * Math.sin(t * 60)) : 0;
    skyT = mix(skyT, [.8, .8, 1], fl * 0.5); skyH = mix(skyH, [.85, .85, 1], fl * 0.5);

    // where the sun and moon sit on screen
    const toU = (h: number) => 0.5 + (h / Math.PI) * 0.6;
    const toV = (a: number) => BASE - (a / 70) * BASE;
    const su = toU(sun.H), sv = toV(sun.alt), mu = toU(moon.H), mv = toV(moon.alt);
    const moonSide = (s.el < Math.PI ? 1 : -1) * (city.lat < 0 ? -1 : 1);
    const moonPh = s.el < Math.PI ? s.el : 2 * Math.PI - s.el;

    // the Eiffel Tower sparkles for five minutes on the hour after dark
    // (Paris is a whole number of hours from UTC, so UTC minutes are local minutes)
    const localMin = new Date(now).getUTCMinutes();
    const sparkle = city.id === "paris" && night > 0.5 && localMin < 5 && timeMode === "live";

    const backlit = smooth(18, -1, alt) * (1 - night);
    const litP = 0.06 + 0.52 * smooth(6, -6, alt);
    const fog = wk === "fog" ? 0.65 : 0;
    const mist = morning ? 0.4 * smooth(-8, -1, alt) * smooth(9, 2, alt) : 0;
    const fogC = mix(skyH, grey, 0.5);
    const cloudTh = 0.74 - 0.38 * cover;
    const drift = t * (0.004 + weather.wind * 0.0006);
    const px = washData.data;

    for (let y = 0; y < rows; y++) {
      const v = (y + 0.5) / rows;
      for (let x = 0; x < cols; x++) {
        const u = (x + 0.5) / cols;
        const i = y * cols + x;
        let col: RGB, g: string | null = null;

        if (y < baseRow) {
          const m = mat[i];
          if (m) {
            // ----- building -----
            switch (m) {
              case M_FAR: col = mix(skyH, sil, 0.45 + 0.35 * night); break;
              case M_MID: col = mix(skyH, sil, 0.72 + 0.2 * night); break;
              case M_PAINT: col = mix(scale([.82, .3, .17], 0.25 + 0.75 * light), sil, night * 0.5); break;
              case M_WHITE: col = mix(scale([.94, .93, .88], 0.3 + 0.7 * light), skyH, 0.1); break;
              case M_STEEL: col = mix(mix(scale([.7, .75, .82], 0.25 + 0.75 * light), skyH, 0.25), [.72, .76, .86], night * 0.55); break;
              case M_GOLD: col = mix(scale([.8, .66, .4], 0.25 + 0.75 * light), sil, night * 0.4); break;
              default: col = mix(sil, skyT, 0.1);
            }
            // with the sun low behind it, the skyline turns to silhouette
            col = mix(col, sil, backlit * (m <= M_MID ? 0.5 : 0.62));
            g = MAT_GLYPH[m];
            if (win[i] && x % 2 === 0 && y % 2 === 1) {
              const hw = hash(x + cityIndex * 977, y);
              const epoch = Math.floor(t / (25 + hw * 50) + hw * 10);
              const on = hash(x * 3 + epoch, y + 7) < litP * (m === M_FAR ? 0.7 : 1);
              if (on && night + (1 - light) * 0.5 > 0.25) {
                col = mix(col, hw > 0.85 ? [.75, .85, 1] : [1, .8, .45], 0.55 + 0.45 * night); g = "#";
              } else { col = mix(col, light > 0.6 ? skyH : scale(col, 0.6), 0.25); g = "."; }
            }
            const L = lit[i];
            if (L === L_BEACON) {
              const on = Math.sin(t * 3.5 + x * 0.7) > 0.3;
              if (on) { col = mix(col, [1, .15, .1], 0.4 + 0.6 * night); g = "*"; }
            } else if (L === L_GLOW) {
              col = mix(col, [1, .78, .45], night * 0.8);
            } else if (L === L_SPARKLE) {
              col = mix(col, [1, .72, .32], night * 0.85);
              if (sparkle && hash(x + Math.floor(t * 9) * 31, y) > 0.72) { col = [1, 1, 1]; g = "*"; }
            } else if (L === L_COLOUR) {
              col = mix(col, hsv((t * 0.03 + v * 0.6 + cityIndex * 0.13) % 1, 0.6, 1), night * 0.8);
            }
          } else {
            // ----- sky -----
            col = mix(skyH, skyT, Math.pow(smooth(BASE, 0, v), 0.8));
            const ds = Math.hypot((u - su) * A, v - sv);
            if (sun.alt > -4) col = mix(col, sunC, clamp(Math.exp(-ds * 5) * 0.75 * sunVis));
            const dm = Math.hypot((u - mu) * A, v - mv);
            if (moon.alt > -2) col = mix(col, [.85, .88, 1], clamp(Math.exp(-dm * 11) * 0.3 * night * starVis));
            // stars
            const h = hash(x, y);
            if (night > 0.05 && starVis > 0.1 && h > 0.991 && dm > 0.08 && v < BASE - 0.04) {
              const tw = 0.55 + 0.45 * Math.sin(t * (1 + h * 4) + h * 99);
              col = mix(col, [1, 1, 1], night * tw * starVis); g = h > 0.997 ? "+" : "*";
            }
            // sun disc
            if (sun.alt > -1 && ds < 0.045) { col = mix(col, mix(sunC, [1, 1, 1], 0.45), sunVis); g = "@"; }
            // moon disc, with its real phase
            if (moon.alt > -1 && dm < 0.034) {
              const lx = ((u - mu) * A) / 0.034, ly = (v - mv) / 0.034;
              const lz = Math.sqrt(Math.max(0, 1 - lx * lx - ly * ly));
              const isLit = lx * moonSide * Math.sin(moonPh) - lz * Math.cos(moonPh) > 0;
              const vis = (0.35 + 0.65 * night) * (1 - cover * 0.8);
              col = mix(col, isLit ? [.96, .95, .86] : mix(skyT, [.3, .32, .38], 0.4), vis);
              g = isLit ? "@" : g;
            }
            // clouds
            if (v < BASE - 0.03) {
              const n = fbm(u * 2.4 * A * 0.45 - drift, v * 6 + 3);
              const c = smooth(cloudTh, cloudTh + 0.2, n) * smooth(BASE, BASE - 0.3, v);
              if (c > 0.01) {
                const dayCloud = mix(mix(skyH, [1, 1, 1], 0.55), sunC, 0.35 * smooth(15, 0, alt) * (1 - night));
                const cc = mix(mix(dayCloud, scale(grey, 0.85), cover * 0.7), mix(skyT, [.18, .19, .24], 0.6), night * 0.75);
                col = mix(col, mix(cc, [.9, .9, 1], fl * 0.6), c * 0.9);
                if (c > 0.3) g = c > 0.7 ? "@" : c > 0.5 ? "%" : "+";
              }
            }
          }
        } else {
          // ----- water: mirror what's above, broken up by ripples -----
          const depth = (y - baseRow) / Math.max(1, rows - baseRow);
          const wob = Math.round(Math.sin(y * 0.9 + t * 1.6) * (1 + depth * 2) + (vnoise(x * 0.3, y * 0.8 + t) - 0.5) * 2);
          const my = 2 * baseRow - y - 1, mx = Math.min(cols - 1, Math.max(0, x + wob));
          const base: RGB = mix(mix(skyH, skyT, 0.4), scale(sil, 0.7), 0.35 + 0.4 * depth);
          col = base;
          if (my >= 0) {
            const j = (my * cols + mx) * 3;
            col = mix(base, [rgb[j], rgb[j + 1], rgb[j + 2]], 0.62 * (1 - depth * 0.55));
          }
          const w = vnoise(u * 30 + t * 0.3, v * 80 - t * 0.9);
          g = w > 0.68 ? "~" : w > 0.45 ? "-" : null;
          if (w > 0.8) col = mix(col, [1, 1, 1], 0.08);
          if (wet && hash(x + Math.floor(t * 7) * 13, y) > 0.985) { g = Math.random() < 0.5 ? "o" : "."; col = mix(col, [.8, .85, .95], 0.3); }
        }

        // fog and dawn mist, thicker low down
        const f = Math.max(fog * (0.35 + 0.55 * smooth(0.15, BASE, v)) * (mat[i] === M_FAR ? 1.3 : 1), mist * smooth(BASE - 0.12, BASE + 0.05, v));
        if (f > 0) col = mix(col, fogC, clamp(f));

        const o = i * 3;
        rgb[o] = col[0]; rgb[o + 1] = col[1]; rgb[o + 2] = col[2];
        const lum = 0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2];
        glyphs[i] = g || (mat[i] ? RAMP[Math.min(RAMP.length - 1, Math.floor(lum * RAMP.length))] : AIR[Math.min(AIR.length - 1, Math.floor(lum * AIR.length))]);
      }
    }

    // ------------------------------------------------------------ things that move
    const put = (x: number, y: number, ch: string, c: RGB, k = 1) => {
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= cols || y >= rows || ch === " ") return;
      const o = (y * cols + x) * 3;
      const m = mix([rgb[o], rgb[o + 1], rgb[o + 2]], c, k);
      rgb[o] = m[0]; rgb[o + 1] = m[1]; rgb[o + 2] = m[2]; glyphs[y * cols + x] = ch;
    };
    const sprite = (x: number, y: number, art: string[], c: RGB) => art.forEach((line, r) => [...line].forEach((ch, q) => put(x + q, y + r, ch, c)));
    const birdC = mix(sil, [.05, .05, .08], 0.5);
    const calm = !wet && wk !== "snow";

    if (calm && phase === "dawn") {
      // a V of birds crossing left to right
      const p = (t / 32) % 1, lx = (p * 1.4 - 0.2) * cols, ly = rows * (0.24 + 0.02 * Math.sin(t * 0.7));
      for (let b = 0; b < 9; b++) {
        const k = Math.ceil(b / 2), side = b % 2 ? 1 : -1;
        put(lx - k * 2.2, ly + side * k * 0.9, Math.sin(t * 9 + b) > 0 ? "v" : "-", birdC);
      }
    }
    if (calm && phase === "day") {
      for (let b = 0; b < 4; b++) {
        const bx = (((t * 0.018 + b * 0.31) % 1.3) - 0.15) * cols, by = rows * (0.16 + 0.07 * b / 4 + 0.03 * Math.sin(t * 0.4 + b * 2));
        put(bx, by, Math.sin(t * 6 + b * 3) > -0.2 ? "v" : "^", mix(birdC, [.95, .95, .95], 0.5));
      }
    }
    if (calm && phase === "dusk") {
      // a loose flock heading home, right to left
      const p = (t / 40) % 1, fx = (1.2 - p * 1.4) * cols, fy = rows * (0.3 + 0.04 * Math.sin(t * 0.3));
      for (let b = 0; b < 16; b++) {
        const ox = (fbm(b * 1.7, t * 0.15) - 0.5) * 26, oy = (fbm(b * 2.3 + 9, t * 0.15) - 0.5) * 9;
        put(fx + ox, fy + oy, Math.sin(t * 10 + b) > 0 ? "v" : "w", birdC);
      }
    }
    if (phase === "night" && starVis > 0.4) {
      // the odd shooting star
      const cyc = 13, p = (t % cyc) / cyc, seed = Math.floor(t / cyc);
      if (p < 0.12) {
        const sx0 = hash(seed, 1) * cols * 0.8 + cols * 0.1, sy0 = hash(seed, 2) * rows * 0.25;
        const len = p / 0.12 * 14;
        for (let j = 0; j < 7; j++) put(sx0 + (len - j) * 1.6, sy0 + (len - j) * 0.6, j ? "-" : "*", [1, 1, .9], 1 - j / 7);
      }
    }
    // a plane, every so often
    {
      const cyc = 47, p = (t % cyc) / cyc;
      if (p < 0.45) {
        const px0 = (1.1 - (p / 0.45) * 1.2) * cols, py0 = rows * 0.1;
        if (night > 0.5) {
          const blink = Math.sin(t * 6) > 0.5;
          put(px0, py0, ".", [1, 1, 1], 0.8);
          if (blink) { put(px0 - 1, py0, "*", [1, .2, .2]); put(px0 + 1, py0, "*", [.2, 1, .3]); }
        } else {
          sprite(px0 - 1, py0, ["-o-"], scale(sil, 0.6));
          if (cover < 0.6) for (let j = 2; j < 26; j++) put(px0 + j, py0, "=", [1, 1, 1], 0.5 * (1 - j / 26) * light);
        }
      }
    }
    // a little boat crossing the water
    {
      const cyc = 70, p = (t % cyc) / cyc, bx = (p * 1.3 - 0.15) * cols, by = baseRow + Math.round((rows - baseRow) * 0.35);
      const hull: RGB = mix([.45, .18, .14], sil, night * 0.7), sailC: RGB = mix([.95, .95, .92], sil, night * 0.75);
      sprite(bx + 2, by - 2, ["|\\", "|_\\"], sailC);
      sprite(bx, by, ["\\____/"], hull);
      if (night > 0.4) put(bx + 2, by - 3, "*", [1, .85, .45]);
    }

    // rain, snow, lightning
    if (wet || wk === "snow") {
      const snow = wk === "snow";
      const target = Math.floor(cols * rows * (snow ? 0.006 : 0.011) * (0.5 + weather.intensity));
      while (drops.length < target) drops.push({ x: Math.random() * cols, y: Math.random() * rows, s: 0.6 + Math.random() * 0.6 });
      if (drops.length > target) drops.length = target;
      const slant = clamp(weather.wind / 40, 0, 0.8);
      const rc: RGB = mix([.62, .7, .85], [.9, .92, 1], light * 0.3);
      for (const d of drops) {
        if (snow) { d.y += d.s * rows * 0.07 * dt; d.x += (Math.sin(t + d.s * 20) * 0.6 + slant * 2) * dt * 3; }
        else { d.y += d.s * rows * 1.1 * dt; d.x += slant * d.s * rows * 1.1 * dt * 0.6; }
        if (d.y >= rows) { d.y -= rows; d.x = Math.random() * cols; }
        if (d.x >= cols) d.x -= cols;
        if (snow) put(d.x, d.y, d.s > 0.9 ? "*" : ".", [1, 1, 1], 0.85);
        else put(d.x, d.y, slant > 0.2 ? "/" : "|", rc, 0.55);
      }
    } else drops.length = 0;
    if (flash > 0.55) for (const [bx, by] of bolt) put(bx, by, "\\|/"[Math.floor(Math.random() * 3)], [.95, .9, 1]);

    // ------------------------------------------------------------ paint
    for (let i = 0; i < cols * rows; i++) {
      const o = i * 3, q = i * 4;
      px[q] = 255 * rgb[o] * 0.42; px[q + 1] = 255 * rgb[o + 1] * 0.42; px[q + 2] = 255 * rgb[o + 2] * 0.42; px[q + 3] = 255;
    }
    washX.putImageData(washData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(wash, 0, 0, W, H);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = y * cols + x, o = i * 3;
      ctx.fillStyle = `rgb(${Math.min(255, 290 * Math.pow(clamp(rgb[o]), 0.7)) | 0},${Math.min(255, 290 * Math.pow(clamp(rgb[o + 1]), 0.7)) | 0},${Math.min(255, 290 * Math.pow(clamp(rgb[o + 2]), 0.7)) | 0})`;
      ctx.fillText(glyphs[i], x * CW, y * CH);
    }
    info = { ...info, phase };
  }

  // ------------------------------------------------------------ loop
  const STEP = 1000 / 30;
  let last = performance.now(), acc = 0, frames = 0, fpsT = last, visible = true, raf = 0, slow = 0;
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    acc += now - last; last = now;
    if (acc < STEP) return;
    acc %= STEP;
    frame(now / 1000);
    frames++;
    if (now - fpsT > 1000) { info = { ...info, fps: frames }; frames = 0; fpsT = now; onInfo?.(info); }
  }
  const start = () => {
    if (reduced) return;
    if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); }
  };
  const pause = () => { cancelAnimationFrame(raf); raf = 0; };
  const redraw = () => { frame(performance.now() / 1000); onInfo?.(info); };

  const onResize = () => { resize(); if (!raf) redraw(); };
  const onVis = () => (document.hidden ? pause() : start());
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); else pause(); });
  const ro = new ResizeObserver(onResize);
  ro.observe(canvas);
  document.addEventListener("visibilitychange", onVis);
  io.observe(canvas);
  if (reduced) slow = window.setInterval(redraw, 60000); // keep the still frame on the right time of day
  resize();
  redraw();
  start();

  return {
    setCity(c: City) { city = c; cityIndex = CITIES.indexOf(c); buildMask(); if (!raf) redraw(); },
    setTime(m: TimeMode) { timeMode = m; if (!raf) redraw(); },
    setWeather(w: WeatherState) { weather = w; if (!raf) redraw(); },
    stop() {
      pause(); io.disconnect(); ro.disconnect(); clearInterval(slow);
      document.removeEventListener("visibilitychange", onVis);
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
