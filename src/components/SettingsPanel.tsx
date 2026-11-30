"use client";

import { useEffect, useRef, useState } from "react";
import { HttpError, saveSettings } from "@/lib/client";
import { SPEED_MAX, type PlayerSettings } from "@/lib/types";
import s from "./SettingsPanel.module.css";

const PRESETS = [
  { v: 0, label: "0 · final" },
  { v: 0.5, label: "0.5 · lento" },
  { v: 1, label: "1 · normal" },
  { v: 2, label: "2 · rápido" },
];

type SaveState = "idle" | "saving" | "saved" | "error";

export default function SettingsPanel({
  event,
  initial,
  onUnauthorized,
}: {
  event: string;
  initial: PlayerSettings;
  onUnauthorized: () => void;
}) {
  const [speed, setSpeed] = useState(initial.speed);
  const [names, setNames] = useState(initial.names);
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // guarda un momento después del último cambio (el slider manda muchos)
  const save = (next: { speed?: number; names?: boolean }, delay = 350) => {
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

  const changeSpeed = (v: number, delay?: number) => {
    setSpeed(v);
    save({ speed: v, names }, delay);
  };
  const toggleNames = () => {
    const v = !names;
    setNames(v);
    save({ speed, names: v }, 0);
  };

  return (
    <section className={s.panel}>
      <div className={s.head}>
        <h2>Player</h2>
        <span className={`${s.state} ${state === "error" ? s.err : ""}`}>
          {state === "saving" ? "Guardando…" : state === "saved" ? "Guardado ✓ · el player lo aplica en unos segundos" : state === "error" ? "No se pudo guardar" : ""}
        </span>
      </div>

      <div className={s.row}>
        <span className={s.label}>Velocidad de dibujo</span>
        <input
          className={s.slider}
          type="range"
          min={0}
          max={SPEED_MAX}
          step={0.1}
          value={speed}
          onChange={(e) => changeSpeed(Number(e.target.value))}
          aria-label="Velocidad de dibujo"
        />
        <span className={s.value}>{speed === 0 ? "sin animación" : `${speed}×`}</span>
      </div>
      <div className={s.presets}>
        {PRESETS.map((p) => (
          <button key={p.v} className={speed === p.v ? s.on : ""} onClick={() => changeSpeed(p.v, 0)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className={s.row}>
        <span className={s.label}>Nombre debajo del dibujo</span>
        <button className={`${s.toggle} ${names ? s.toggleOn : ""}`} onClick={toggleNames} aria-pressed={names}>
          <span className={s.knob} />
          {names ? "Se muestra" : "Oculto"}
        </button>
      </div>

      <p className={s.keys}>
        Teclas en el player: <b>Espacio</b> pausa · <b>B</b> anterior · <b>N</b> siguiente · <b>M</b> nombre · <b>R</b>{" "}
        aleatorio · <b>H</b> panel · <b>F</b> pantalla completa
      </p>
    </section>
  );
}
