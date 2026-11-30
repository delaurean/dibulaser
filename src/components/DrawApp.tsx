"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RAINBOW_K, drawAll, drawStroke, hueToHex, simplify, strokeLength } from "@/lib/draw";
import { readEvent } from "@/lib/client";
import type { Point, Stroke } from "@/lib/types";
import { LIMITS } from "@/lib/validate";
import s from "./DrawApp.module.css";

const PRESETS = ["#ffffff", "#ff2d2d", "#ff8a00", "#ffe600", "#22ff55", "#00e5ff", "#2f5bff", "#ff2dd8"];
const SIZE_UNIT = 0.0025; // grosor normalizado por paso del slider
const RAINBOW = "rainbow"; // "color" especial: pincel arcoíris
const RAINBOW_CSS = "linear-gradient(90deg, #ff1a1a, #ff9900, #ffff1a, #1aff1a, #1affff, #1a1aff, #ff1aff)";

type Phase = "draw" | "name" | "sending" | "done";
type Live = { stroke: Stroke; brush: [number, number]; finger: [number, number]; pointerId: number };

function useStoredState<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw) as T;
    } catch {}
    return initial;
  });
  const set = useCallback(
    (next: T) => {
      setV(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
    },
    [key],
  );
  return [v, set] as const;
}

export default function DrawApp() {
  const stageRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const sideRef = useRef(0);
  const strokesRef = useRef<Stroke[]>([]);
  const liveStroke = useRef<Live | null>(null);
  const t0 = useRef<number | null>(null);
  const hueRef = useRef(0); // tono actual del pincel arcoíris (grados)
  const raf = useRef(0);

  const [side, setSide] = useState(0);
  const [count, setCount] = useState(0); // nº de trazos (para re-render de botones)
  const [phase, setPhase] = useState<Phase>("draw");
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [event] = useState(readEvent);

  const [color, setColor] = useStoredState("dl_color", "#ffffff");
  const [sizeStep, setSizeStep] = useStoredState("dl_size", 6);
  const [assisted, setAssisted] = useStoredState("dl_assist", true);
  const [intensity, setIntensity] = useStoredState("dl_intensity", 50);
  const [name, setName] = useStoredState("dl_name", "");

  // los manejadores de puntero leen siempre los valores actuales
  const opts = useRef({ color, size: sizeStep * SIZE_UNIT, assisted, intensity });
  useEffect(() => {
    opts.current = { color, size: sizeStep * SIZE_UNIT, assisted, intensity };
  }, [color, sizeStep, assisted, intensity]);

  // ---------- tamaño del lienzo (cuadrado) ----------
  const setupCanvas = useCallback((c: HTMLCanvasElement | null, px: number) => {
    if (!c) return null;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(px * dpr);
    c.height = Math.round(px * dpr);
    c.style.width = c.style.height = `${px}px`;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }, []);

  const redrawBase = useCallback(() => {
    const c = baseRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const px = sideRef.current;
    ctx.clearRect(0, 0, px, px);
    drawAll(ctx, strokesRef.current, px, px);
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const px = Math.floor(Math.min(r.width, r.height));
      if (px <= 0 || px === sideRef.current) return;
      sideRef.current = px;
      setSide(px);
      setupCanvas(baseRef.current, px);
      setupCanvas(liveRef.current, px);
      redrawBase();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [setupCanvas, redrawBase]);

  // ---------- render del trazo en curso ----------
  const renderLive = useCallback(() => {
    raf.current = 0;
    const c = liveRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const px = sideRef.current;
    ctx.clearRect(0, 0, px, px);
    const l = liveStroke.current;
    if (!l) return;
    drawStroke(ctx, l.stroke, px, px, l.stroke.points.slice()); // copia: el trazo en curso sigue creciendo
    if (opts.current.assisted) {
      // "cuerda" del trazo asistido: del pincel al dedo
      const [bx, by] = l.brush;
      const [fx, fy] = l.finger;
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx * px, by * px);
      ctx.lineTo(fx * px, fy * px);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(fx * px, fy * px, 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, []);
  const scheduleLive = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(renderLive);
  }, [renderLive]);

  const toNorm = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = liveRef.current!.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    ];
  };

  const totalPoints = () => strokesRef.current.reduce((n, st) => n + st.points.length, 0);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (liveStroke.current || phase !== "draw") return;
    if (strokesRef.current.length >= LIMITS.strokesMax) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    const p = toNorm(e);
    const now = e.timeStamp;
    if (t0.current === null) t0.current = now;
    const { color, size } = opts.current;
    const first: Point = [p[0], p[1], Math.round(now - t0.current)];
    // arcoíris: empieza en el tono donde terminó el trazo anterior
    const h0 = Math.round(hueRef.current * 100) / 100;
    liveStroke.current = {
      pointerId: e.pointerId,
      brush: p,
      finger: p,
      stroke:
        color === RAINBOW
          ? { color: hueToHex(h0), size, points: [first], rainbow: { h0, k: RAINBOW_K } }
          : { color, size, points: [first] },
    };
    scheduleLive();
  };

  const addPoint = (p: [number, number], ts: number) => {
    const l = liveStroke.current!;
    l.finger = p;
    let cand: [number, number] = p;
    if (opts.current.assisted) {
      // pincel con cuerda (lazy brush): el trazo sigue al dedo a distancia r
      const r = 0.004 + (opts.current.intensity / 100) * 0.05;
      const dx = p[0] - l.brush[0];
      const dy = p[1] - l.brush[1];
      const d = Math.hypot(dx, dy);
      if (d <= r) return;
      const k = (d - r) / d;
      l.brush = [l.brush[0] + dx * k, l.brush[1] + dy * k];
      cand = l.brush;
    }
    const pts = l.stroke.points;
    const last = pts[pts.length - 1];
    if (Math.hypot(cand[0] - last[0], cand[1] - last[1]) < 0.0025) return;
    if (totalPoints() + pts.length >= LIMITS.pointsMax) return;
    pts.push([cand[0], cand[1], Math.round(ts - (t0.current ?? ts))]);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const l = liveStroke.current;
    if (!l || e.pointerId !== l.pointerId) return;
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
    if (evs.length) for (const ev of evs) addPoint(toNorm(ev), ev.timeStamp);
    else addPoint(toNorm(e), e.timeStamp);
    scheduleLive();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const l = liveStroke.current;
    if (!l || e.pointerId !== l.pointerId) return;
    liveStroke.current = null;
    const eps = opts.current.assisted ? 0.0018 : 0.0008;
    const pts: Point[] = simplify(l.stroke.points, eps).map((p) => [
      Math.round(p[0] * 10000) / 10000,
      Math.round(p[1] * 10000) / 10000,
      p[2],
    ]);
    strokesRef.current.push({ ...l.stroke, points: pts });
    const rb = l.stroke.rainbow;
    if (rb) hueRef.current = (rb.h0 + rb.k * strokeLength(pts)) % 360; // el siguiente sigue desde aquí
    setCount(strokesRef.current.length);
    redrawBase();
    scheduleLive();
  };

  // ---------- acciones ----------
  const undo = () => {
    const removed = strokesRef.current.pop();
    if (removed?.rainbow) hueRef.current = removed.rainbow.h0; // el arcoíris vuelve a donde empezaba ese trazo
    if (!strokesRef.current.length) t0.current = null;
    setCount(strokesRef.current.length);
    redrawBase();
  };

  const clearAll = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 2500);
      return;
    }
    setConfirmClear(false);
    strokesRef.current = [];
    t0.current = null;
    setCount(0);
    redrawBase();
  };

  const send = async () => {
    const n = name.trim();
    if (!n) return;
    setPhase("sending");
    setError(null);
    try {
      const res = await fetch("/api/drawings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event, name: n, strokes: strokesRef.current }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setPhase("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar");
      setPhase("name");
    }
  };

  const again = () => {
    strokesRef.current = [];
    t0.current = null;
    setCount(0);
    redrawBase();
    setPhase("draw");
  };

  const isRainbow = color === RAINBOW;
  const isCustom = !isRainbow && !PRESETS.includes(color.toLowerCase());
  const dotPx = Math.max(2, sizeStep * SIZE_UNIT * (side || 300));

  return (
    <main className={s.app}>
      <header className={s.header}>
        <span className={s.logo}>dibu_laser</span>
        <span className={s.hint}>Dibuja con el dedo ✦ saldrá por el láser</span>
      </header>

      <div className={s.stage} ref={stageRef}>
        <div className={s.canvasWrap} style={{ width: side, height: side }}>
          <canvas ref={baseRef} className={s.canvas} />
          <canvas
            ref={liveRef}
            className={s.canvas}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            onContextMenu={(e) => e.preventDefault()}
          />
          {count === 0 && phase === "draw" && <div className={s.empty}>Toca y arrastra para dibujar</div>}
        </div>
      </div>

      <section className={s.tools}>
        <div className={s.row}>
          <div className={s.swatches}>
            {PRESETS.map((c) => (
              <button
                key={c}
                aria-label={`Color ${c}`}
                className={`${s.swatch} ${color.toLowerCase() === c ? s.active : ""}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
            <button
              aria-label="Pincel arcoíris"
              title="Arcoíris"
              className={`${s.swatch} ${isRainbow ? s.active : ""}`}
              style={{ background: RAINBOW_CSS }}
              onClick={() => setColor(RAINBOW)}
            />
            <label
              className={`${s.swatch} ${s.custom} ${isCustom ? s.active : ""}`}
              style={isCustom ? { background: color } : undefined}
              aria-label="Elegir otro color"
            >
              <span className={s.plus}>+</span>
              <input type="color" value={isRainbow ? "#ffffff" : color} onChange={(e) => setColor(e.target.value)} />
            </label>
          </div>
        </div>

        <div className={s.row}>
          <span className={s.label}>Grosor</span>
          <input
            className={s.slider}
            type="range"
            min={1}
            max={30}
            value={sizeStep}
            onChange={(e) => setSizeStep(Number(e.target.value))}
          />
          <span className={s.dotBox}>
            <span className={s.dot} style={{ width: dotPx, height: dotPx, background: isRainbow ? RAINBOW_CSS : color }} />
          </span>
        </div>

        <div className={s.row}>
          <button
            className={`${s.toggle} ${assisted ? s.on : ""}`}
            onClick={() => setAssisted(!assisted)}
            aria-pressed={assisted}
          >
            <span className={s.knob} />
            Asistido
          </button>
          <input
            className={s.slider}
            type="range"
            min={0}
            max={100}
            value={intensity}
            disabled={!assisted}
            onChange={(e) => setIntensity(Number(e.target.value))}
            aria-label="Intensidad del suavizado"
          />
          <span className={s.value}>{assisted ? intensity : "—"}</span>
        </div>

        <div className={`${s.row} ${s.actions}`}>
          <button onClick={undo} disabled={!count}>
            ↶ Deshacer
          </button>
          <button className={confirmClear ? "danger" : ""} onClick={clearAll} disabled={!count}>
            {confirmClear ? "¿Seguro?" : "Borrar"}
          </button>
          <button className="primary" onClick={() => setPhase("name")} disabled={!count}>
            Enviar →
          </button>
        </div>
      </section>

      {(phase === "name" || phase === "sending") && (
        <div className={s.sheet} onClick={() => phase === "name" && setPhase("draw")}>
          <form
            className={s.card}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <h2>¿Cómo te llamas?</h2>
            <p className={s.muted}>Tu nombre aparecerá junto a tu dibujo.</p>
            <input
              type="text"
              autoFocus
              maxLength={LIMITS.nameMax}
              placeholder="Nombre o usuario"
              value={name}
              onChange={(e) => setName(e.target.value)}
              enterKeyHint="send"
            />
            {error && <p className={s.error}>{error}</p>}
            <div className={s.cardActions}>
              <button type="button" onClick={() => setPhase("draw")} disabled={phase === "sending"}>
                Volver
              </button>
              <button type="submit" className="primary" disabled={!name.trim() || phase === "sending"}>
                {phase === "sending" ? "Enviando…" : "Enviar dibujo"}
              </button>
            </div>
          </form>
        </div>
      )}

      {phase === "done" && (
        <div className={s.sheet}>
          <div className={s.card}>
            <h2>¡Listo, {name.trim()}! ✦</h2>
            <p className={s.muted}>Tu dibujo está en la cola y saldrá en breve.</p>
            <div className={s.cardActions}>
              <button className="primary" onClick={again}>
                Dibujar otro
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
