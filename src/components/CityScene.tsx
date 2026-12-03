"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CITIES,
  describeWeather,
  startCityScene,
  type SceneInfo,
  type TimeMode,
  type WeatherKind,
  type WeatherState,
} from "@/lib/cityScene";

type Live = { code: number; cloud: number; temp: number; wind: number; sunrise: string; sunset: string; at: number };
type Controls = ReturnType<typeof startCityScene>;

const TIMES: TimeMode[] = ["live", "dawn", "day", "dusk", "night"];
const WEATHERS: ("live" | WeatherKind)[] = ["live", "clear", "cloudy", "rain", "snow", "fog", "storm"];
const PRESETS: Record<WeatherKind, Omit<WeatherState, "kind">> = {
  clear: { cloud: 0.1, wind: 8, intensity: 0 },
  cloudy: { cloud: 0.75, wind: 12, intensity: 0 },
  rain: { cloud: 0.9, wind: 14, intensity: 0.7 },
  snow: { cloud: 0.85, wind: 6, intensity: 0.7 },
  fog: { cloud: 0.6, wind: 3, intensity: 0 },
  storm: { cloud: 0.95, wind: 30, intensity: 1 },
};
const FRESH = 10 * 60 * 1000;

const shadow = { textShadow: "0 0 18px rgba(0,0,0,.75), 0 0 4px rgba(0,0,0,.6)" };

const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={on}
    className={`rounded-[3px] border px-2 py-px transition-colors ${
      on ? "border-[#e8c36a] text-[#e8c36a]" : "border-white/10 text-[#8a9387] hover:text-[#d7dccf]"
    }`}
  >
    {children}
  </button>
);

const CityScene = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controls = useRef<Controls | null>(null);
  const cache = useRef<Record<string, Live>>({});
  const [cityId, setCityId] = useState("kl");
  const [time, setTime] = useState<TimeMode>("live");
  const [weatherMode, setWeatherMode] = useState<"live" | WeatherKind>("live");
  const [live, setLive] = useState<Live | null>(null);
  const [wxError, setWxError] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [info, setInfo] = useState<SceneInfo | null>(null);
  const city = CITIES.find((c) => c.id === cityId) ?? CITIES[0];

  // start the scene once
  useEffect(() => {
    if (!canvasRef.current) return;
    controls.current = startCityScene(canvasRef.current, setInfo);
    return () => controls.current?.stop();
  }, []);

  // the clock
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => { controls.current?.setCity(city); }, [city]);
  useEffect(() => { controls.current?.setTime(time); }, [time]);

  // live weather for the chosen city, from Open-Meteo (free, no key), refreshed every 10 minutes
  useEffect(() => {
    let cancelled = false;
    let ctrl: AbortController | null = null;
    const load = async () => {
      const hit = cache.current[city.id];
      if (hit && Date.now() - hit.at < FRESH) { setLive(hit); setWxError(false); return; }
      try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}`
          + `&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m&daily=sunrise,sunset&timezone=${encodeURIComponent(city.tz)}&forecast_days=1`;
        ctrl?.abort();
        const c = (ctrl = new AbortController());
        const timer = window.setTimeout(() => c.abort(), 10000);
        const r = await fetch(url, { signal: c.signal }).finally(() => clearTimeout(timer));
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        const v: Live = {
          code: j.current.weather_code, cloud: j.current.cloud_cover, temp: j.current.temperature_2m, wind: j.current.wind_speed_10m,
          sunrise: String(j.daily.sunrise[0]).slice(11, 16), sunset: String(j.daily.sunset[0]).slice(11, 16), at: Date.now(),
        };
        cache.current[city.id] = v;
        if (!cancelled) { setLive(v); setWxError(false); }
      } catch {
        if (!cancelled) { setLive(null); setWxError(true); }
      }
    };
    setLive(cache.current[city.id] ?? null);
    load();
    const id = window.setInterval(load, FRESH);
    return () => { cancelled = true; ctrl?.abort(); clearInterval(id); };
  }, [city]);

  // hand the weather to the scene: live, or the one picked
  const liveDesc = live ? describeWeather(live.code) : null;
  useEffect(() => {
    let w: WeatherState;
    if (weatherMode !== "live") w = { kind: weatherMode, ...PRESETS[weatherMode] };
    else if (live && liveDesc) {
      const kind = liveDesc.kind === "clear" && live.cloud > 60 ? "cloudy" : liveDesc.kind;
      w = { kind, cloud: live.cloud / 100, wind: live.wind, intensity: liveDesc.intensity };
    } else w = { kind: "clear", ...PRESETS.clear };
    controls.current?.setWeather(w);
  }, [weatherMode, live, liveDesc?.kind, liveDesc?.intensity]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmt = useMemo(() => ({
    hm: new Intl.DateTimeFormat("en-GB", { timeZone: city.tz, hour: "2-digit", minute: "2-digit", hour12: false }),
    s: new Intl.DateTimeFormat("en-GB", { timeZone: city.tz, second: "2-digit" }),
    date: new Intl.DateTimeFormat("en-GB", { timeZone: city.tz, weekday: "short", day: "numeric", month: "short" }),
    off: new Intl.DateTimeFormat("en-US", { timeZone: city.tz, timeZoneName: "shortOffset" }),
  }), [city.tz]);
  const offset = now ? fmt.off.formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "" : "";

  const weatherLine = weatherMode !== "live"
    ? `showing ${weatherMode}`
    : live && liveDesc
      ? `${liveDesc.label} · ${Math.round(live.temp)}°C · sunrise ${live.sunrise} · sunset ${live.sunset}`
      : wxError ? "weather unavailable right now" : "checking the weather…";

  return (
    <header className="mt-12 flex h-[min(78vh,820px)] min-h-[480px] flex-col overflow-hidden bg-[#07090c]">
      <div className="relative flex-1">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          aria-label={`An animated ASCII skyline of ${city.name} at its current local time and weather`}
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 h-56 w-[34rem] max-w-full"
          style={{ background: "radial-gradient(ellipse at 20% 30%, rgba(7,9,12,.55), rgba(7,9,12,0) 70%)" }}
        />
        <div className="pointer-events-none absolute left-6 top-6 md:left-12 md:top-10" style={shadow}>
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-white/80">
            {city.name}{now ? ` · ${fmt.date.format(now)} · ${offset}` : ""}
          </p>
          <p className="mt-1 font-mono text-5xl font-medium tabular-nums leading-none text-white md:text-7xl" aria-live="off">
            {now ? fmt.hm.format(now) : "--:--"}
            <span className="text-2xl text-white/55 md:text-4xl">:{now ? fmt.s.format(now).padStart(2, "0") : "--"}</span>
          </p>
          <p className="mt-2 font-mono text-xs text-white/80">{weatherLine}</p>
          {time !== "live" && (
            <p className="mt-2 font-mono text-xs text-[#e8c36a]">previewing {time}, not the real sky</p>
          )}
        </div>
      </div>

      <div className="space-y-1.5 border-t border-white/10 bg-[#07090c] px-6 py-2.5 font-mono text-xs text-[#6b7368] backdrop-blur-sm md:px-12">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="City">
          {CITIES.map((c) => (
            <Chip key={c.id} on={c.id === cityId} onClick={() => setCityId(c.id)}>
              <span className="hidden sm:inline">{c.name}</span>
              <span className="sm:hidden">{c.short}</span>
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Time of day">
            <span className="mr-1">sky</span>
            {TIMES.map((m) => <Chip key={m} on={time === m} onClick={() => setTime(m)}>{m}</Chip>)}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Weather">
            <span className="mr-1">weather</span>
            {WEATHERS.map((m) => <Chip key={m} on={weatherMode === m} onClick={() => setWeatherMode(m)}>{m}</Chip>)}
          </div>
          <span className="ml-auto text-[#d7dccf]">
            <span className="text-[#7bd88f]">● </span>
            {info ? `${info.phase} · ${info.fps} fps` : "running"}
          </span>
        </div>
      </div>
    </header>
  );
};

export default CityScene;
