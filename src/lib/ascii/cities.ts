// The eight skylines. Each is drawn once, with ordinary canvas paths, into a tiny
// canvas with one pixel per character cell. The pixel's channels say what the cell
// is: R = material, G = windows (high bit) + which building (low bits, so each
// building can be shaded as a box), B = a light (beacon, floodlit crown...).

import type { TreeKind } from "./flora";

export const M_FAR = 1, M_MID = 2, M_DARK = 3, M_PAINT = 4, M_WHITE = 5, M_STEEL = 6, M_GOLD = 7;
export const L_BEACON = 1, L_GLOW = 2, L_SPARKLE = 3, L_COLOUR = 4;

type Style = [number, boolean, number];
const st = (mat: number, win = false, light = 0): Style => [mat, win, light];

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

export function makeKit(c: CanvasRenderingContext2D, cols: number, rows: number, baseRow: number, unitX: number, S: number, xs: number, hash: (a: number, b: number) => number): Kit {
  const cx = cols / 2;
  let ax = 0, id = 0;
  const X = (x: number) => cx + ax * xs * unitX + x * S * unitX;
  const Y = (h: number) => baseRow - h * S * rows;
  const Wd = (w: number) => Math.max(1, w * S * unitX);
  const col = ([m, w, l]: Style, same = false) => {
    if (!same) id = (id + 1) & 15;
    return `rgb(${m * 32},${(w ? 128 : 0) + id * 8},${l * 63})`;
  };
  return {
    at(x) { ax = x; },
    box(x, w, h, s, h0 = 0) {
      const ww = Wd(w), top = Y(h), bot = Y(h0);
      c.fillStyle = col(s); c.fillRect(Math.round(X(x) - ww / 2), Math.round(top), Math.round(ww), Math.max(1, Math.round(bot - top)));
    },
    poly(pts, s) {
      c.fillStyle = col(s); c.beginPath();
      pts.forEach(([x, h], i) => (i ? c.lineTo(X(x), Y(h)) : c.moveTo(X(x), Y(h))));
      c.closePath(); c.fill();
    },
    ell(x, h, rx, ry, s) {
      c.fillStyle = col(s); c.beginPath();
      c.ellipse(X(x), Y(h), Math.max(0.6, rx * S * unitX), Math.max(0.6, ry * S * rows), 0, 0, Math.PI * 2); c.fill();
    },
    line(x0, h0, x1, h1, thick, s) {
      c.strokeStyle = col(s, true); c.lineWidth = Wd(thick); c.beginPath(); c.moveTo(X(x0), Y(h0)); c.lineTo(X(x1), Y(h1)); c.stroke();
    },
    ring(x, h, r, thick, s) {
      c.strokeStyle = col(s); c.lineWidth = Wd(thick); c.beginPath();
      c.ellipse(X(x), Y(h), r * S * unitX, r * S * rows, 0, 0, Math.PI * 2); c.stroke();
    },
    light(x, h, code) {
      c.fillStyle = `rgb(${M_DARK * 32},${id * 8},${code * 63})`; c.fillRect(Math.round(X(x) - 0.5), Math.round(Y(h)), 1, 1);
    },
    cut(draw) { c.globalCompositeOperation = "destination-out"; draw(); c.globalCompositeOperation = "source-over"; },
    fill(mat, minH, maxH, seed, o = {}) {
      const { center = 0, offset = 0, wMin = 0.03, wMax = 0.08 } = o;
      let px = 0, i = 0;
      const r = () => hash(seed, i++);
      while (px < cols) {
        const w = Math.max(3, Math.round((wMin + (wMax - wMin) * r()) * S * unitX));
        const xu = (px + w / 2 - cx) / unitX / xs - offset;
        const k = center ? 0.35 + 0.65 * Math.exp(-((xu / center) ** 2)) : 1;
        const h = (minH + (maxH - minH) * r()) * k;
        const top = Math.round(Y(h));
        c.fillStyle = col(st(mat, true)); c.fillRect(px, top, w, baseRow - top);
        const roll = r();
        if (roll > 0.72 && w > 4) {
          const sw = Math.max(2, Math.round(w * 0.55)); const sh = Math.round(h * 0.12 * S * rows) + 1;
          c.fillStyle = col(st(mat, true), true); c.fillRect(px + Math.round((w - sw) / 2), top - sh, sw, sh);
        } else if (roll < 0.12 && mat === M_MID && h > maxH * 0.6) {
          const ant = Math.round(0.05 * S * rows) + 1;
          c.fillStyle = col(st(mat), true); c.fillRect(px + Math.floor(w / 2), top - ant, 1, ant);
          c.fillStyle = `rgb(${mat * 32},${id * 8},${L_BEACON * 63})`; c.fillRect(px + Math.floor(w / 2), top - ant, 1, 1);
        }
        px += w + (r() < 0.3 ? 1 : 0);
      }
    },
  };
}

const steps = (k: Kit, x: number, tiers: [number, number][], s: Style) => {
  let h0 = 0;
  for (const [w, h] of tiers) { k.box(x, w, h, s, h0 ? h0 - 0.002 : 0); h0 = h; }
};

type Mix = [TreeKind, number][];
export type Flora = {
  far: Mix; near: Mix; front: Mix;
  shift: number;              // days later (+) or earlier (-) than a typical autumn
  ground: "grass" | "sand";
};

export type City = {
  id: string; name: string; short: string; lat: number; lon: number; tz: string;
  flora: Flora;
  draw: (k: Kit) => void;
};

export const CITIES: City[] = [
  {
    id: "kl", name: "Kuala Lumpur", short: "KL", lat: 3.139, lon: 101.687, tz: "Asia/Kuala_Lumpur",
    flora: { far: [["raintree", .6], ["palm", .4]], near: [["raintree", .55], ["palm", .45]], front: [["raintree", .6], ["palm", .4]], shift: 0, ground: "grass" },
    draw(k) {
      k.fill(M_FAR, 0.06, 0.16, 11);
      k.fill(M_MID, 0.05, 0.2, 12, { center: 0.9 });
      k.at(0.86); // Merdeka 118
      k.poly([[-0.045, 0], [0.045, 0], [0.034, 0.36], [0.02, 0.5], [0.006, 0.58], [-0.006, 0.58], [-0.02, 0.5], [-0.034, 0.36]], st(M_STEEL, true));
      k.line(0, 0.57, 0, 0.74, 0.005, st(M_STEEL)); k.light(0, 0.74, L_BEACON);
      k.at(0); // Petronas Twin Towers and skybridge
      for (const x of [-0.09, 0.09]) {
        steps(k, x, [[0.07, 0.38], [0.058, 0.43], [0.046, 0.47], [0.034, 0.5], [0.022, 0.53], [0.012, 0.56]], st(M_STEEL, true));
        k.line(x, 0.56, x, 0.66, 0.004, st(M_STEEL)); k.light(x, 0.66, L_BEACON);
      }
      k.box(0, 0.12, 0.25, st(M_STEEL), 0.232);
      k.line(-0.03, 0.232, -0.06, 0.16, 0.004, st(M_STEEL)); k.line(0.03, 0.232, 0.06, 0.16, 0.004, st(M_STEEL));
      k.at(0.5); // KL Tower
      k.box(0, 0.022, 0.4, st(M_DARK));
      k.ell(0, 0.43, 0.042, 0.022, st(M_DARK, false, L_GLOW));
      k.box(0, 0.03, 0.47, st(M_DARK), 0.445);
      k.line(0, 0.47, 0, 0.6, 0.005, st(M_DARK)); k.light(0, 0.6, L_BEACON);
    },
  },
  {
    id: "tokyo", name: "Tokyo", short: "TYO", lat: 35.676, lon: 139.65, tz: "Asia/Tokyo",
    flora: { far: [["evergreen", .3], ["ginkgo", .25], ["maple", .25], ["sakura", .2]], near: [["sakura", .4], ["ginkgo", .3], ["maple", .3]], front: [["maple", .4], ["sakura", .35], ["pine", .25]], shift: 20, ground: "grass" },
    draw(k) {
      k.at(0.78); // Mount Fuji, far behind
      k.poly([[-0.55, 0], [-0.12, 0.21], [-0.05, 0.245], [0.05, 0.245], [0.12, 0.21], [0.55, 0]], st(M_MID));
      k.poly([[-0.12, 0.21], [-0.05, 0.245], [0.05, 0.245], [0.12, 0.21], [0.08, 0.18], [0.04, 0.2], [0, 0.175], [-0.045, 0.2], [-0.08, 0.185]], st(M_WHITE));
      k.fill(M_FAR, 0.05, 0.14, 21);
      k.fill(M_MID, 0.04, 0.17, 22, { center: 1.2 });
      k.at(-0.38); // Tokyo Tower
      k.poly([[-0.078, 0], [0.078, 0], [0.012, 0.4], [-0.012, 0.4]], st(M_PAINT, false, L_GLOW));
      k.cut(() => k.ell(0, 0, 0.045, 0.06, st(M_PAINT)));
      k.box(0, 0.056, 0.215, st(M_WHITE, false, L_GLOW), 0.195);
      k.box(0, 0.03, 0.335, st(M_WHITE, false, L_GLOW), 0.32);
      k.line(0, 0.4, 0, 0.5, 0.005, st(M_PAINT, false, L_GLOW)); k.light(0, 0.5, L_BEACON);
      k.at(0.32); // Tokyo Skytree
      k.poly([[-0.034, 0], [0.034, 0], [0.012, 0.6], [-0.012, 0.6]], st(M_STEEL, false, L_COLOUR));
      k.ell(0, 0.37, 0.032, 0.014, st(M_STEEL, false, L_COLOUR));
      k.ell(0, 0.47, 0.024, 0.01, st(M_STEEL, false, L_COLOUR));
      k.line(0, 0.6, 0, 0.77, 0.005, st(M_STEEL)); k.light(0, 0.77, L_BEACON);
    },
  },
  {
    id: "sydney", name: "Sydney", short: "SYD", lat: -33.857, lon: 151.215, tz: "Australia/Sydney",
    flora: { far: [["eucalyptus", .45], ["jacaranda", .3], ["palm", .25]], near: [["jacaranda", .5], ["eucalyptus", .3], ["palm", .2]], front: [["jacaranda", .5], ["eucalyptus", .3], ["palm", .2]], shift: 0, ground: "grass" },
    draw(k) {
      k.fill(M_FAR, 0.04, 0.1, 31);
      k.fill(M_MID, 0.04, 0.24, 32, { center: 0.45, offset: 0.1 });
      k.at(-0.42); // Opera House
      k.box(0, 0.38, 0.03, st(M_DARK));
      const sail = (x: number, w: number, h: number) =>
        k.poly([[x, 0.03], [x + w * 0.12, 0.03 + h * 0.7], [x + w * 0.22, 0.03 + h], [x + w * 0.55, 0.03 + h * 0.75], [x + w, 0.03]], st(M_WHITE, false, L_GLOW));
      sail(-0.17, 0.11, 0.1); sail(-0.1, 0.13, 0.135); sail(-0.02, 0.15, 0.16);
      sail(0.07, 0.08, 0.07); sail(0.11, 0.09, 0.09);
      k.at(0.42); // Harbour Bridge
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
    flora: { far: [["palm", 1]], near: [["palm", .8], ["evergreen", .2]], front: [["palm", 1]], shift: 0, ground: "sand" },
    draw(k) {
      k.fill(M_FAR, 0.05, 0.12, 41);
      k.fill(M_MID, 0.06, 0.27, 42, { center: 0.9 });
      k.at(-0.62); // Burj Al Arab
      k.poly([[-0.04, 0], [0.065, 0], [0.05, 0.12], [0.025, 0.22], [-0.025, 0.29], [-0.04, 0.29]], st(M_WHITE, false, L_COLOUR));
      k.box(0.065, 0.035, 0.205, st(M_WHITE), 0.195);
      k.at(0.04); // Burj Khalifa
      steps(k, 0, [[0.085, 0.18], [0.07, 0.3], [0.058, 0.42], [0.046, 0.52], [0.034, 0.6], [0.024, 0.67], [0.015, 0.72], [0.009, 0.77]], st(M_STEEL, true));
      k.line(0, 0.77, 0, 0.87, 0.004, st(M_STEEL)); k.light(0, 0.87, L_BEACON);
      k.at(0.62); // Dubai Frame
      k.box(-0.055, 0.022, 0.26, st(M_GOLD, false, L_GLOW)); k.box(0.055, 0.022, 0.26, st(M_GOLD, false, L_GLOW));
      k.box(0, 0.132, 0.26, st(M_GOLD, false, L_GLOW), 0.235);
    },
  },
  {
    id: "london", name: "London", short: "LDN", lat: 51.507, lon: -0.128, tz: "Europe/London",
    flora: { far: [["plane", .6], ["evergreen", .4]], near: [["plane", .7], ["evergreen", .3]], front: [["plane", .6], ["deciduous", .4]], shift: 8, ground: "grass" },
    draw(k) {
      k.fill(M_FAR, 0.04, 0.11, 51);
      k.fill(M_MID, 0.04, 0.15, 52);
      k.at(-0.6); // Palace of Westminster and the Elizabeth Tower
      k.box(0.13, 0.24, 0.09, st(M_GOLD, true));
      for (let x = 0.03; x < 0.25; x += 0.035) k.box(x, 0.008, 0.12, st(M_GOLD));
      k.box(0.22, 0.04, 0.17, st(M_GOLD, true));
      k.box(0, 0.042, 0.3, st(M_GOLD, true));
      k.box(0, 0.036, 0.29, st(M_WHITE, false, L_GLOW), 0.25);
      k.box(0, 0.03, 0.325, st(M_GOLD), 0.3);
      k.poly([[-0.022, 0.325], [0.022, 0.325], [0, 0.41]], st(M_DARK));
      k.at(-0.08); // London Eye
      k.ring(0, 0.2, 0.17, 0.006, st(M_WHITE, false, L_COLOUR));
      for (let a = 0; a < 16; a++) {
        const th = (a / 16) * Math.PI * 2;
        k.line(0, 0.2, Math.cos(th) * 0.17, 0.2 + Math.sin(th) * 0.17, 0.002, st(M_WHITE));
        k.box(Math.cos(th) * 0.175, 0.012, 0.2 + Math.sin(th) * 0.175 + 0.006, st(M_WHITE, false, L_COLOUR), 0.2 + Math.sin(th) * 0.175 - 0.006);
      }
      k.line(0, 0.2, -0.06, 0, 0.007, st(M_WHITE)); k.line(0, 0.2, 0.05, 0, 0.007, st(M_WHITE));
      k.at(0.42); // The Shard
      k.poly([[-0.05, 0], [0.05, 0], [0.005, 0.48], [-0.004, 0.5]], st(M_STEEL, true)); k.light(0, 0.5, L_BEACON);
      k.at(0.7); // The Gherkin
      k.ell(0, 0.11, 0.034, 0.115, st(M_STEEL, true)); k.box(0, 0.068, 0.11, st(M_STEEL, true));
    },
  },
  {
    id: "paris", name: "Paris", short: "PAR", lat: 48.857, lon: 2.352, tz: "Europe/Paris",
    flora: { far: [["plane", .7], ["evergreen", .3]], near: [["plane", .8], ["deciduous", .2]], front: [["plane", .5], ["deciduous", .5]], shift: 5, ground: "grass" },
    draw(k) {
      k.at(0.72); // Montmartre and the Sacré-Cœur
      k.poly([[-0.4, 0], [-0.16, 0.06], [0.14, 0.07], [0.4, 0]], st(M_FAR));
      k.box(0, 0.09, 0.1, st(M_WHITE, false, L_GLOW), 0.06);
      k.ell(0, 0.12, 0.026, 0.035, st(M_WHITE, false, L_GLOW));
      k.ell(-0.035, 0.105, 0.012, 0.02, st(M_WHITE, false, L_GLOW)); k.ell(0.035, 0.105, 0.012, 0.02, st(M_WHITE, false, L_GLOW));
      k.line(0, 0.15, 0, 0.18, 0.004, st(M_WHITE));
      k.fill(M_FAR, 0.03, 0.07, 61);
      k.fill(M_MID, 0.04, 0.075, 62, { wMin: 0.05, wMax: 0.12 });
      k.at(-0.12); // Eiffel Tower
      const e = st(M_DARK, false, L_SPARKLE);
      k.poly([[-0.13, 0], [-0.07, 0.08], [-0.035, 0.15], [-0.022, 0.28], [-0.008, 0.44], [0, 0.5], [0.008, 0.44], [0.022, 0.28], [0.035, 0.15], [0.07, 0.08], [0.13, 0]], e);
      k.cut(() => k.ell(0, 0, 0.075, 0.1, e));
      k.box(0, 0.105, 0.162, e, 0.145); k.box(0, 0.056, 0.29, e, 0.275);
      k.line(0, 0.5, 0, 0.56, 0.004, e); k.light(0, 0.56, L_BEACON);
    },
  },
  {
    id: "nyc", name: "New York", short: "NYC", lat: 40.713, lon: -74.006, tz: "America/New_York",
    flora: { far: [["deciduous", .6], ["evergreen", .4]], near: [["deciduous", .6], ["ginkgo", .2], ["evergreen", .2]], front: [["deciduous", .5], ["maple", .3], ["evergreen", .2]], shift: 3, ground: "grass" },
    draw(k) {
      k.fill(M_FAR, 0.08, 0.2, 71);
      k.fill(M_MID, 0.07, 0.28, 72, { center: 1.3 });
      k.at(-0.28); // Empire State Building
      steps(k, 0, [[0.09, 0.3], [0.07, 0.36], [0.05, 0.4]], st(M_DARK, true));
      steps(k, 0, [[0.03, 0.44], [0.018, 0.47]], st(M_DARK, false, L_COLOUR));
      k.line(0, 0.47, 0, 0.55, 0.005, st(M_DARK)); k.light(0, 0.55, L_BEACON);
      k.at(0.02); // Chrysler Building
      k.box(0, 0.05, 0.33, st(M_DARK, true));
      k.ell(0, 0.34, 0.024, 0.03, st(M_STEEL, false, L_GLOW)); k.ell(0, 0.37, 0.016, 0.03, st(M_STEEL, false, L_GLOW)); k.ell(0, 0.395, 0.009, 0.025, st(M_STEEL, false, L_GLOW));
      k.line(0, 0.4, 0, 0.46, 0.003, st(M_STEEL));
      k.at(0.58); // One World Trade Center
      k.poly([[-0.045, 0], [0.045, 0], [0.022, 0.5], [-0.022, 0.5]], st(M_STEEL, true));
      k.line(0, 0.5, 0, 0.63, 0.004, st(M_STEEL)); k.light(0, 0.63, L_BEACON);
    },
  },
  {
    id: "sf", name: "San Francisco", short: "SF", lat: 37.775, lon: -122.419, tz: "America/Los_Angeles",
    flora: { far: [["cypress", .5], ["eucalyptus", .3], ["deciduous", .2]], near: [["cypress", .4], ["palm", .3], ["ginkgo", .3]], front: [["cypress", .4], ["palm", .3], ["plane", .3]], shift: 15, ground: "grass" },
    draw(k) {
      k.at(0);
      k.poly([[-1.6, 0], [-1.2, 0.07], [-0.9, 0.11], [-0.7, 0.06], [-0.4, 0.04], [0, 0.03], [0.6, 0.08], [1.0, 0.05], [1.6, 0.09], [1.6, 0]], st(M_FAR));
      k.fill(M_FAR, 0.04, 0.1, 81, { center: 0.6, offset: 0.4 });
      k.fill(M_MID, 0.04, 0.2, 82, { center: 0.35, offset: 0.5 });
      k.at(-0.55); // Golden Gate Bridge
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
      k.at(0.4); // Transamerica Pyramid
      k.poly([[-0.036, 0], [0.036, 0], [0.005, 0.38], [-0.005, 0.38]], st(M_WHITE, true));
      k.line(0, 0.38, 0, 0.45, 0.003, st(M_WHITE)); k.light(0, 0.45, L_BEACON);
      k.at(0.64); // Salesforce Tower
      k.box(0, 0.056, 0.34, st(M_STEEL, true)); k.ell(0, 0.34, 0.028, 0.03, st(M_STEEL, false, L_COLOUR));
    },
  },
];
