"use client";

import { useEffect, useRef, useState } from "react";
import { HttpError, saveSettings } from "@/lib/client";
import { ROT_LIMIT, ROT_SPEED, SPEED_MAX, type DrawingMeta, type PlayerSettings } from "@/lib/types";
import Preview from "./Preview";
import s from "./SettingsPanel.module.css";

const SPEEDS = [0, 0.5, 1, 2, 4];

type Editable = Omit<PlayerSettings, "updatedAt">;
type SaveState = "idle" | "saving" | "saved" | "error";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const speedLabel = (v: number) => (v === 0.5 ? ".5" : String(v));

/** Campo numérico que acepta escribir "-" o vacío y solo guarda al salir del campo o pulsar Enter. */
function NumberField({
  value,
  min,
  max,
  onCommit,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (v: number) => void;
  label: string;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const commit = () => {
    setFocused(false);
    const v = Number(text.replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(v)) return setText(String(value));
    const c = Math.round(clamp(v, min, max));
    setText(String(c));
    if (c !== value) onCommit(c);
  };
  return (
    <input
      className={s.number}
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={focused ? text : String(value)}
      onFocus={() => {
        setText(String(value));
        setFocused(true);
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`${s.switch} ${on ? s.switchOn : ""}`} onClick={onChange} />
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  shown,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  shown: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className={s.row}>
      <span className={s.label}>{label}</span>
      <input
        className={s.slider}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
      <span className={s.value}>{shown}</span>
    </div>
  );
}

export default function SettingsPanel({
  event,
  initial,
  items,
  onUnauthorized,
}: {
  event: string;
  initial: PlayerSettings;
  /** dibujos visibles, los más nuevos primero (para el Preview) */
  items: DrawingMeta[];
  onUnauthorized: () => void;
}) {
  const [cfg, setCfg] = useState<Editable>(() => {
    const { updatedAt: _ignored, ...rest } = initial;
    void _ignored;
    return rest;
  });
  const [state, setState] = useState<SaveState>("idle");
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem("dl_player_panel") === "1";
    } catch {
      return false;
    }
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const toggleOpen = () => {
    const v = !open;
    setOpen(v);
    try {
      localStorage.setItem("dl_player_panel", v ? "1" : "0");
    } catch {}
  };

  // cambia y guarda un momento después del último cambio (los deslizadores mandan muchos)
  const update = (patch: Partial<Editable>, delay = 350) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    if (timer.current) clearTimeout(timer.current);
    setState("saving");
    timer.current = setTimeout(async () => {
      try {
        await saveSettings(event, next);
        setState("saved");
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) return onUnauthorized();
        setState("error");
      }
    }, delay);
  };

  const onOff = (v: boolean) => (v ? <b>on</b> : <span className={s.off}>off</span>);

  return (
    <section className={s.panel}>
      <button className={s.summary} onClick={toggleOpen} aria-expanded={open}>
        <span className={s.title}>Player</span>
        <span className={s.caret}>{open ? "▴" : "▾"}</span>
        <span className={s.sum}>
          Velocidad trazo <b>{cfg.speed === 0 ? "0" : `${cfg.speed}×`}</b> · Nombre {onOff(cfg.names)} · Rotación {onOff(cfg.rotate)} · Onda{" "}
          {onOff(cfg.wave)}
        </span>
        <span className={`${s.state} ${state === "error" ? s.err : ""}`}>
          {state === "saving" ? "Guardando…" : state === "saved" ? "Guardado ✓" : state === "error" ? "No se pudo guardar" : ""}
        </span>
      </button>

      {open && (
        <div className={s.body}>
          <div className={s.previewCol}>
            <span className={s.previewLabel}>Preview</span>
            <Preview items={items} look={cfg} />
          </div>

          <div className={s.cols}>
            <div className={s.col}>
              <div className={`${s.group} ${s.row}`}>
                <span className={s.label}>Nombre</span>
                <span className={s.spacer} />
                <Switch on={cfg.names} label="Nombre" onChange={() => update({ names: !cfg.names }, 0)} />
              </div>
              <div className={s.group}>
                <Slider
                  label="Velocidad trazo"
                  value={cfg.speed}
                  min={0}
                  max={SPEED_MAX}
                  step={0.1}
                  shown={cfg.speed === 0 ? "0" : `${cfg.speed}×`}
                  onChange={(v) => update({ speed: v })}
                />
                <div className={s.presets}>
                  {SPEEDS.map((v) => (
                    <button key={v} className={cfg.speed === v ? s.on : ""} onClick={() => update({ speed: v }, 0)}>
                      {speedLabel(v)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className={s.col}>
              <div className={s.group}>
                <div className={s.row}>
                  <span className={s.label}>Rotación</span>
                  <span className={s.spacer} />
                  <Switch on={cfg.rotate} label="Rotación" onChange={() => update({ rotate: !cfg.rotate }, 0)} />
                </div>
                {cfg.rotate && (
                  <div className={s.sub}>
                    <div className={s.row}>
                      <span className={`${s.label} ${s.labelAuto}`}>inicio → final</span>
                      <NumberField
                        label="Ángulo de inicio"
                        value={cfg.rotFrom}
                        min={-ROT_LIMIT}
                        max={ROT_LIMIT}
                        onCommit={(v) => update({ rotFrom: v }, 0)}
                      />
                      <span className={s.unit}>° →</span>
                      <NumberField
                        label="Ángulo final"
                        value={cfg.rotTo}
                        min={-ROT_LIMIT}
                        max={ROT_LIMIT}
                        onCommit={(v) => update({ rotTo: v }, 0)}
                      />
                      <span className={s.unit}>°</span>
                    </div>
                    <Slider
                      label="Velocidad de giro"
                      value={cfg.rotSpeed}
                      min={ROT_SPEED.min}
                      max={ROT_SPEED.max}
                      step={1}
                      shown={`${cfg.rotSpeed}°/s`}
                      onChange={(v) => update({ rotSpeed: v })}
                    />
                    <Slider
                      label="Profundidad"
                      value={cfg.depth}
                      min={0}
                      max={1}
                      step={0.05}
                      shown={`${Math.round(cfg.depth * 100)}%`}
                      onChange={(v) => update({ depth: v })}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className={s.col}>
              <div className={s.group}>
                <div className={s.row}>
                  <span className={s.label}>Onda</span>
                  <span className={s.spacer} />
                  <Switch on={cfg.wave} label="Onda" onChange={() => update({ wave: !cfg.wave }, 0)} />
                </div>
                {cfg.wave && (
                  <div className={s.sub}>
                    <Slider
                      label="Ancho"
                      value={cfg.waveW}
                      min={0}
                      max={1}
                      step={0.05}
                      shown={`${Math.round(cfg.waveW * 100)}%`}
                      onChange={(v) => update({ waveW: v })}
                    />
                    <Slider
                      label="Alto"
                      value={cfg.waveH}
                      min={0}
                      max={1}
                      step={0.05}
                      shown={`${Math.round(cfg.waveH * 100)}%`}
                      onChange={(v) => update({ waveH: v })}
                    />
                  </div>
                )}
              </div>
            </div>

            <p className={s.keys}>␣ pausa · B ‹ · N › · M nombre · R azar · G giro · H · F</p>
          </div>
        </div>
      )}
    </section>
  );
}
