"use client";

import { useEffect, useRef, useState } from "react";
import { HttpError, saveSettings } from "@/lib/client";
import { ROT_LIMIT, ROT_SECONDS, SPEED_MAX, type PlayerSettings } from "@/lib/types";
import s from "./SettingsPanel.module.css";

const SPEED_PRESETS = [
  { v: 0, label: "0 · final" },
  { v: 0.5, label: "0.5 · lento" },
  { v: 1, label: "1 · normal" },
  { v: 2, label: "2 · rápido" },
];

const ROT_PRESETS = [
  { from: 0, to: 360, label: "0° → 360° · vuelta" },
  { from: -360, to: 360, label: "−360° → 360° · dos vueltas" },
  { from: -40, to: 40, label: "−40° → 40° · balanceo" },
];

type Editable = Omit<PlayerSettings, "updatedAt">;
type SaveState = "idle" | "saving" | "saved" | "error";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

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

export default function SettingsPanel({
  event,
  initial,
  onUnauthorized,
}: {
  event: string;
  initial: PlayerSettings;
  onUnauthorized: () => void;
}) {
  const [cfg, setCfg] = useState<Editable>(() => {
    const { updatedAt: _ignored, ...rest } = initial;
    void _ignored;
    return rest;
  });
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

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

  const span = cfg.rotTo - cfg.rotFrom;
  const loops = span !== 0 && Math.abs(span) % 360 === 0;

  return (
    <section className={s.panel}>
      <div className={s.head}>
        <h2>Player</h2>
        <span className={`${s.state} ${state === "error" ? s.err : ""}`}>
          {state === "saving"
            ? "Guardando…"
            : state === "saved"
              ? "Guardado ✓ · el player lo aplica en unos segundos"
              : state === "error"
                ? "No se pudo guardar"
                : ""}
        </span>
      </div>

      {/* Velocidad */}
      <div className={s.row}>
        <span className={s.label}>Velocidad de dibujo</span>
        <input
          className={s.slider}
          type="range"
          min={0}
          max={SPEED_MAX}
          step={0.1}
          value={cfg.speed}
          onChange={(e) => update({ speed: Number(e.target.value) })}
          aria-label="Velocidad de dibujo"
        />
        <span className={s.value}>{cfg.speed === 0 ? "sin animación" : `${cfg.speed}×`}</span>
      </div>
      <div className={s.presets}>
        {SPEED_PRESETS.map((p) => (
          <button key={p.v} className={cfg.speed === p.v ? s.on : ""} onClick={() => update({ speed: p.v }, 0)}>
            {p.label}
          </button>
        ))}
      </div>

      {/* Nombre */}
      <div className={s.row}>
        <span className={s.label}>Nombre debajo del dibujo</span>
        <button
          className={`${s.toggle} ${cfg.names ? s.toggleOn : ""}`}
          onClick={() => update({ names: !cfg.names }, 0)}
          aria-pressed={cfg.names}
        >
          <span className={s.knob} />
          {cfg.names ? "Se muestra" : "Oculto"}
        </button>
      </div>

      {/* Rotación 3D */}
      <div className={s.row}>
        <span className={s.label}>Rotación 3D (eje Y)</span>
        <button
          className={`${s.toggle} ${cfg.rotate ? s.toggleOn : ""}`}
          onClick={() => update({ rotate: !cfg.rotate }, 0)}
          aria-pressed={cfg.rotate}
        >
          <span className={s.knob} />
          {cfg.rotate ? "Girando" : "Apagada"}
        </button>
      </div>

      {cfg.rotate && (
        <div className={s.sub}>
          <div className={s.row}>
            <span className={s.label}>Ángulo de inicio → final</span>
            <span className={s.angles}>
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
            </span>
          </div>
          <div className={s.presets}>
            {ROT_PRESETS.map((p) => (
              <button
                key={p.label}
                className={cfg.rotFrom === p.from && cfg.rotTo === p.to ? s.on : ""}
                onClick={() => update({ rotFrom: p.from, rotTo: p.to }, 0)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className={s.note}>
            {span === 0
              ? "Inicio y final iguales: el dibujo se queda quieto en ese ángulo."
              : loops
                ? Math.abs(span) === 360
                  ? "Es una vuelta entera: gira sin parar."
                  : `Son ${Math.abs(span) / 360} vueltas enteras: gira sin parar.`
                : "No es una vuelta entera: va del inicio al final y vuelve, con suavidad."}{" "}
            Cada dibujo nuevo empieza en el ángulo de inicio. Entre −360° y 360°.
          </p>

          <div className={s.row}>
            <span className={s.label}>Tiempo de inicio a final</span>
            <input
              className={s.slider}
              type="range"
              min={ROT_SECONDS.min}
              max={60}
              step={1}
              value={Math.min(60, cfg.rotSeconds)}
              onChange={(e) => update({ rotSeconds: Number(e.target.value) })}
              aria-label="Segundos de inicio a final"
            />
            <span className={s.value}>{cfg.rotSeconds} s</span>
          </div>

          <div className={s.row}>
            <span className={s.label}>Profundidad entre trazos</span>
            <input
              className={s.slider}
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={cfg.depth}
              onChange={(e) => update({ depth: Number(e.target.value) })}
              aria-label="Profundidad entre trazos"
            />
            <span className={s.value}>{cfg.depth === 0 ? "plano" : `${Math.round(cfg.depth * 100)}%`}</span>
          </div>
        </div>
      )}

      <p className={s.keys}>
        Teclas en el player: <b>Espacio</b> pausa · <b>B</b> anterior · <b>N</b> siguiente · <b>M</b> nombre · <b>R</b>{" "}
        aleatorio · <b>H</b> panel · <b>F</b> pantalla completa
      </p>
    </section>
  );
}
