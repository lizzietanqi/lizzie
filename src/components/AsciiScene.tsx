"use client";

import { useEffect, useRef, useState } from "react";
import { startScene, type SceneControls, type SceneStats } from "@/lib/asciiScene";

const modes: { label: string; value: number | null }[] = [
  { label: "auto", value: null },
  { label: "dawn", value: 0 },
  { label: "day", value: 0.25 },
  { label: "dusk", value: 0.5 },
  { label: "night", value: 0.75 },
];

const AsciiScene = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controls = useRef<SceneControls | null>(null);
  const [mode, setMode] = useState<string>("auto");
  const [stats, setStats] = useState<SceneStats | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    controls.current = startScene(canvasRef.current, setStats);
    return () => controls.current?.stop();
  }, []);

  return (
    <header className="relative mt-12 h-[62vh] min-h-[380px] max-h-[720px] overflow-hidden bg-[#07090c]">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full cursor-crosshair"
        aria-label="An animated ASCII landscape: a coast with a lighthouse, the sea and a meadow, moving from dawn to night"
      />
      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-white/10 bg-[#07090c]/85 px-6 py-2.5 font-mono text-xs text-[#6b7368] backdrop-blur-sm md:px-12">
        <div className="flex gap-1.5" role="group" aria-label="Time of day">
          {modes.map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => { setMode(m.label); controls.current?.setPhase(m.value); }}
              className={`rounded-[3px] border px-2 py-px transition-colors ${
                mode === m.label ? "border-[#e8c36a] text-[#e8c36a]" : "border-white/10 hover:text-[#d7dccf]"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span>stars <span className="text-[#d7dccf]">{stats?.stars ?? 0}</span></span>
        <span>fireflies <span className="text-[#d7dccf]">{stats?.fireflies ?? 0}</span></span>
        <span className="ml-auto text-[#d7dccf]">
          <span className="text-[#7bd88f]">● </span>
          {stats ? `${stats.phaseName} · ${stats.fps} fps` : "running"}
        </span>
      </div>
    </header>
  );
};

export default AsciiScene;
