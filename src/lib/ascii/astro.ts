// Sun, moon and time-zone helpers. Low-precision formulas, good to a fraction of a
// degree: plenty for a picture, and no network needed.

const RAD = Math.PI / 180;
export type HorPos = { alt: number; H: number }; // altitude in degrees, hour angle in radians (-pi..pi, negative = morning)

function eqToHor(ra: number, dec: number, d: number, lat: number, lon: number): HorPos {
  const gmst = (280.46061837 + 360.98564736629 * d) * RAD;
  let H = gmst + lon * RAD - ra;
  H = Math.atan2(Math.sin(H), Math.cos(H));
  const la = lat * RAD;
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  return { alt: alt / RAD, H };
}

const days = (ms: number) => ms / 86400000 - 10957.5; // days since J2000

function sunEq(d: number) {
  const g = (357.529 + 0.98560028 * d) * RAD;
  const L = (280.459 + 0.98564736 * d) * RAD + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  return { ra: Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec: Math.asin(Math.sin(e) * Math.sin(L)), L, e };
}

export function sunAlt(ms: number, lat: number, lon: number) {
  const d = days(ms), s = sunEq(d);
  return eqToHor(s.ra, s.dec, d, lat, lon).alt;
}

/** Sun and moon positions, and the moon's elongation from the sun (0 = new, pi = full). */
export function skyAt(ms: number, lat: number, lon: number) {
  const d = days(ms), s = sunEq(d);
  const sun = eqToHor(s.ra, s.dec, d, lat, lon);
  const ML = (218.316 + 13.176396 * d) * RAD, MM = (134.963 + 13.064993 * d) * RAD, MF = (93.272 + 13.22935 * d) * RAD;
  const l = ML + 6.289 * RAD * Math.sin(MM), b = 5.128 * RAD * Math.sin(MF);
  const moon = eqToHor(
    Math.atan2(Math.sin(l) * Math.cos(s.e) - Math.tan(b) * Math.sin(s.e), Math.cos(l)),
    Math.asin(Math.sin(b) * Math.cos(s.e) + Math.cos(b) * Math.sin(s.e) * Math.sin(l)), d, lat, lon);
  const el = (((l - s.L) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return { sun, moon, el };
}

/** Minutes the time zone is ahead of UTC at that moment (e.g. +480 for Kuala Lumpur). */
export function tzOffsetMin(tz: string, ms: number): number {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
    .formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = part.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3] || "0", 10));
}

/** Day of the year (0-365) in that time zone. */
export function dayOfYear(ms: number, tz: string) {
  const local = ms + tzOffsetMin(tz, ms) * 60000;
  const d = new Date(local);
  return Math.floor((local - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000);
}

/** Sunrise, solar noon and sunset (UTC ms) for the local day containing `ms`. */
export function sunTimes(ms: number, lat: number, lon: number, tz: string) {
  const off = tzOffsetMin(tz, ms) * 60000;
  const local = ms + off;
  const start = local - (((local % 86400000) + 86400000) % 86400000) - off;
  const STEP = 10 * 60000, H0 = -0.833;
  const refine = (a: number, b: number, rising: boolean) => {
    for (let i = 0; i < 10; i++) {
      const m = (a + b) / 2, up = sunAlt(m, lat, lon) >= H0;
      if (up === rising) b = m; else a = m;
    }
    return (a + b) / 2;
  };
  let prev = sunAlt(start, lat, lon), rise = start + 6 * 3600000, set = start + 18 * 3600000, noon = start + 12 * 3600000, best = -99;
  let gotRise = false, gotSet = false;
  for (let t = start + STEP; t <= start + 86400000; t += STEP) {
    const a = sunAlt(t, lat, lon);
    if (!gotRise && prev < H0 && a >= H0) { rise = refine(t - STEP, t, true); gotRise = true; }
    if (!gotSet && prev >= H0 && a < H0) { set = refine(t - STEP, t, false); gotSet = true; }
    if (a > best) { best = a; noon = t; }
    prev = a;
  }
  return { rise, noon, set };
}
