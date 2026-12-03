// An animated landscape drawn as coloured characters on a canvas: a coast with a
// lighthouse, the sea and a meadow, moving through dawn, day, dusk and night.
// Every cell of the grid gets a colour from a few layered functions of (u, v, t),
// then a character is chosen for it and drawn in that colour over a soft wash.

type RGB = [number, number, number];
type Palette = { skyT: RGB; skyH: RGB; sun: RGB; sea: RGB; far: RGB; near: RGB; grass: RGB; light: number };

export type SceneStats = { phaseName: string; stars: number; fireflies: number; fps: number };
export type SceneControls = { setPhase: (p: number | null) => void; stop: () => void };

const NAMES = ["dawn", "day", "dusk", "night"];
const KEYS: Palette[] = [
  { skyT: [.22, .25, .48], skyH: [.98, .66, .52], sun: [1, .78, .58], sea: [.30, .36, .52], far: [.36, .30, .42], near: [.20, .27, .23], grass: [.40, .52, .30], light: .7 },
  { skyT: [.20, .45, .86], skyH: [.68, .84, .95], sun: [1, .97, .86], sea: [.12, .42, .62], far: [.34, .48, .54], near: [.18, .42, .20], grass: [.46, .70, .30], light: 1 },
  { skyT: [.16, .13, .36], skyH: [1, .48, .28], sun: [1, .52, .28], sea: [.28, .20, .33], far: [.28, .16, .28], near: [.12, .13, .13], grass: [.30, .33, .20], light: .55 },
  { skyT: [.02, .03, .09], skyH: [.08, .10, .20], sun: [.85, .88, 1], sea: [.04, .07, .14], far: [.06, .07, .12], near: [.03, .05, .05], grass: [.10, .16, .12], light: .2 },
];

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
const wrap = (p: number) => ((p % 1) + 1) % 1;

function palette(p: number): Palette {
  const f = wrap(p) * 4, i = Math.floor(f) % 4, j = (i + 1) % 4, t = smooth(0, 1, f - Math.floor(f));
  const a = KEYS[i], b = KEYS[j];
  return {
    skyT: mix(a.skyT, b.skyT, t), skyH: mix(a.skyH, b.skyH, t), sun: mix(a.sun, b.sun, t), sea: mix(a.sea, b.sea, t),
    far: mix(a.far, b.far, t), near: mix(a.near, b.near, t), grass: mix(a.grass, b.grass, t), light: a.light + (b.light - a.light) * t,
  };
}

const RAMP = ".,:-=+*#%@";
const HOR = 0.56;
const CYCLE = 90; // seconds per full day in auto mode
const LH_U = 0.2; // lighthouse position
const meadowTop = (u: number) => 0.79 + 0.05 * Math.sin(u * 3.1 + 0.6) + 0.03 * fbm(u * 4, 1.7);
const farTop = (u: number) => HOR - (0.03 + 0.14 * fbm(u * 3, 5)) * smooth(0.58, 0.1, u) - 0.004;
const nearTop = (u: number) => 1.15 + (0.58 - 1.15) * smooth(0.52, 0.97, u) + 0.03 * fbm(u * 5, 9);

export function startScene(canvas: HTMLCanvasElement, onStats?: (s: SceneStats) => void): SceneControls {
  const ctx = canvas.getContext("2d")!;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const bg = document.createElement("canvas");
  const bgx = bg.getContext("2d")!;
  let bgData: ImageData;
  let CW = 8, CH = 12, cols = 0, rows = 0, W = 0, H = 0, A = 1;
  let phase = 0.42, target: number | null = null;
  const mouse = { x: -1, y: -1, on: false };
  const flies = Array.from({ length: 22 }, (_, i) => ({
    x: hash(i, 7), y: 0.74 + hash(i, 11) * 0.22, sp: 0.3 + hash(i, 3) * 0.7, ph: hash(i, 5) * 6.28,
  }));
  let stats: SceneStats = { phaseName: "dusk", stars: 0, fireflies: 0, fps: 30 };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    if (!W || !H) return;
    CW = W < 600 ? 6 : 8; CH = W < 600 ? 9 : 12;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cols = Math.ceil(W / CW); rows = Math.ceil(H / CH); A = W / H;
    ctx.font = `bold ${CH - 1}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.textBaseline = "top";
    bg.width = cols; bg.height = rows;
    bgData = bgx.createImageData(cols, rows);
  }

  function frame(t: number) {
    if (!cols || !rows) return;
    const P = palette(phase);
    const night = smooth(0.55, 0.22, P.light);
    const isSun = wrap(phase) < 0.5;
    const q = (wrap(phase) % 0.5) / 0.5;
    const sx = 0.12 + 0.76 * q, sy = HOR + 0.02 - 0.46 * Math.sin(Math.PI * q);
    const lampY = farTop(LH_U) - 0.075;
    const beam = Math.cos(t * 0.9);

    const fmap = new Map<number, number>();
    let fcount = 0;
    if (night > 0.2) for (const f of flies) {
      const fx = (f.x + 0.04 * Math.sin(t * f.sp + f.ph)) % 1;
      const fy = f.y + 0.03 * Math.sin(t * f.sp * 1.7 + f.ph * 2);
      const blink = Math.max(0, Math.sin(t * 2 * f.sp + f.ph * 3));
      if (blink > 0.2) { fmap.set(Math.floor(fy * rows) * cols + Math.floor(fx * cols), blink * night); fcount++; }
    }

    const glyphs: string[] = new Array(cols * rows);
    const colors: string[] = new Array(cols * rows);
    const px = bgData.data;
    let stars = 0;
    const mx = mouse.x / W, my = mouse.y / H;

    for (let y = 0; y < rows; y++) {
      const v = (y + 0.5) / rows;
      for (let x = 0; x < cols; x++) {
        const u = (x + 0.5) / cols;
        let col: RGB, g: string | null = null;
        const mt = meadowTop(u), nt = nearTop(u), ft = farTop(u);

        if (v > mt) {
          const depth = (v - mt) / (1 - mt);
          const n = fbm(u * 34, v * 14);
          const wind = 0.5 + 0.5 * Math.sin(t * 0.3);
          const sway = Math.sin(u * 14 - t * 1.6 + fbm(u * 3, t * 0.2) * 4) * (0.4 + 0.6 * wind);
          col = mix(P.near, P.grass, clamp(0.25 + 0.75 * n + 0.2 * depth));
          if (n > 0.52) g = sway > 0.3 ? "/" : sway < -0.3 ? "\\" : "|";
          else g = n > 0.44 ? "," : ".";
          const fl = hash(x, y);
          if (fl > 0.986 && depth > 0.15) {
            col = fl > 0.995 ? [1, .95, .9] : fl > 0.99 ? [1, .55, .7] : [1, .85, .35];
            col = mix(col, P.near, night * 0.7); g = "*";
          }
        } else if (v > nt) {
          const n = fbm(u * 18, v * 18);
          col = mix(P.near, P.far, 0.25 + 0.35 * n);
          g = n > 0.55 ? "#" : n > 0.45 ? "%" : "=";
        } else if (v >= HOR) {
          const depth = clamp((v - HOR) / (mt - HOR));
          col = mix(mix(P.skyH, P.skyT, 0.25), P.sea, 0.35 + 0.65 * depth);
          const w = vnoise(u * 36 + t * 0.35, v * 95 - t * 0.9);
          if (sy < HOR) {
            const low = smooth(HOR - 0.5, HOR, sy);
            const path = Math.exp(-(((u - sx) * A) ** 2) / (0.0004 + 0.012 * depth)) * (0.35 + 0.65 * low);
            const sp = vnoise(u * 70 + t * 1.8, v * 160 - t);
            col = mix(col, P.sun, path * (0.25 + (sp > 0.62 ? 0.75 : 0)) * (isSun ? 1 : 0.6));
          }
          col = mix(col, [1, 1, 1], w > 0.8 ? 0.12 : 0);
          g = w > 0.7 ? "~" : w > 0.45 ? "-" : null;
        } else if (v > ft) {
          const n = fbm(u * 20, v * 30);
          col = mix(mix(P.far, P.skyH, 0.25), P.near, 0.3 * n);
          g = n > 0.5 ? "^" : null;
        } else {
          col = mix(P.skyH, P.skyT, Math.pow(smooth(HOR, 0, v), 0.8));
          const d = Math.hypot((u - sx) * A, v - sy);
          const r = isSun ? 0.04 : 0.03;
          col = mix(col, P.sun, clamp(Math.exp(-d * (isSun ? 5 : 9)) * (isSun ? 0.7 : 0.35)));
          if (v < 0.47) {
            const c = smooth(0.5, 0.72, fbm(u * 2.4 - t * 0.009, v * 7 + 3)) * smooth(0.48, 0.2, v);
            const lit = mix(mix(P.skyH, [1, 1, 1], 0.45), P.sun, 0.25 * (1 - night));
            col = mix(col, mix(lit, P.skyT, night * 0.6), c * 0.85);
            if (c > 0.35) g = c > 0.7 ? "@" : c > 0.5 ? "%" : "+";
          }
          const h = hash(x, y);
          if (night > 0.05 && h > 0.991 && d > r * 2) {
            const tw = 0.55 + 0.45 * Math.sin(t * (1 + h * 4) + h * 99);
            col = mix(col, [1, 1, 1], night * tw); g = h > 0.997 ? "+" : "*"; stars++;
          }
          if (d < r) { col = mix(P.sun, [1, 1, 1], 0.4); g = "@"; }
        }

        // lighthouse tower, lamp and its sweeping beam
        const lu = (u - LH_U) * A;
        if (Math.abs(lu) < 0.007 && v > lampY && v <= ft + 0.002) {
          col = Math.floor(v * 40) % 2 ? [.85, .82, .78] : [.75, .2, .18];
          col = mix(col, P.near, night * 0.75); g = "#";
        }
        if (Math.abs(lu) < 0.011 && Math.abs(v - lampY) < 0.012) { col = mix([.9, .85, .7], [1, .9, .5], night); g = "@"; }
        if (night > 0.05 && v < mt) {
          const dy = v - lampY;
          if (Math.sign(lu) === Math.sign(beam) && Math.abs(dy) < 0.005 + 0.06 * Math.abs(lu)) {
            const k = night * Math.abs(beam) * Math.exp(-Math.abs(lu) * 1.6) * 0.75;
            col = mix(col, [1, .92, .6], k); if (k > 0.15 && !g) g = "-";
          }
        }

        // cursor lantern, brighter at night
        if (mouse.on) {
          const d = Math.hypot((u - mx) * A, v - my);
          const k = Math.exp(-(d * d) / 0.006) * (0.25 + 0.6 * night);
          if (k > 0.01) col = mix(col, [1, .82, .5], k);
        }

        const ff = fmap.get(y * cols + x);
        if (ff) { col = mix(col, [.95, 1, .5], ff); g = "*"; }

        const lum = 0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2];
        if (!g) g = RAMP[Math.min(RAMP.length - 1, Math.floor(lum * RAMP.length))];
        const i = y * cols + x, o = i * 4;
        px[o] = 255 * col[0] * 0.42; px[o + 1] = 255 * col[1] * 0.42; px[o + 2] = 255 * col[2] * 0.42; px[o + 3] = 255;
        glyphs[i] = g;
        colors[i] = `rgb(${Math.min(255, 290 * Math.pow(clamp(col[0]), 0.7)) | 0},${Math.min(255, 290 * Math.pow(clamp(col[1]), 0.7)) | 0},${Math.min(255, 290 * Math.pow(clamp(col[2]), 0.7)) | 0})`;
      }
    }
    bgx.putImageData(bgData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bg, 0, 0, W, H);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      ctx.fillStyle = colors[i];
      ctx.fillText(glyphs[i], x * CW, y * CH);
    }
    stats = { ...stats, phaseName: NAMES[Math.round(wrap(phase) * 4) % 4], stars, fireflies: fcount };
  }

  // ---------- loop ----------
  const STEP = 1000 / 30;
  let last = performance.now(), acc = 0, frames = 0, fpsT = last, visible = true, raf = 0;
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    acc += now - last; last = now;
    if (acc < STEP) return;
    acc %= STEP;
    if (target === null) phase = wrap(phase + STEP / 1000 / CYCLE);
    else {
      let d = target - wrap(phase); if (d > 0.5) d -= 1; if (d < -0.5) d += 1;
      phase = wrap(phase + d * 0.04);
    }
    frame(now / 1000);
    frames++;
    if (now - fpsT > 1000) { stats = { ...stats, fps: frames }; frames = 0; fpsT = now; onStats?.(stats); }
  }
  const start = () => { if (!raf && visible && !document.hidden && !reduced) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  const pause = () => { cancelAnimationFrame(raf); raf = 0; };
  const redraw = () => { frame(performance.now() / 1000); onStats?.(stats); };

  const onResize = () => { resize(); if (!raf) redraw(); };
  const onMove = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.on = true; };
  const onLeave = () => { mouse.on = false; };
  const onVis = () => (document.hidden ? pause() : start());
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); else pause(); });

  window.addEventListener("resize", onResize);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  document.addEventListener("visibilitychange", onVis);
  io.observe(canvas);
  resize();
  redraw();
  start();

  return {
    setPhase(p) { target = p; if (reduced) { if (p !== null) phase = p; redraw(); } },
    stop() {
      pause(); io.disconnect();
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", onVis);
    },
  };
}
