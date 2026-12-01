"use client";

import { useEffect, useRef, useState } from "react";
import { buildTimeline, drawTimelineAt, rotateY, rotationAngle, rotationCycle, waveOffset, type Timeline, type Xf } from "@/lib/draw";
import { fetchList, getDrawing, peekDrawing } from "@/lib/client";
import { DEFAULT_SETTINGS, type DrawingMeta, type PlayerSettings } from "@/lib/types";
import s from "./PlayerApp.module.css";

// Ajustes fijos por URL. La velocidad y los nombres se cambian desde el admin.
type Cfg = {
  event: string;
  hold: number; // ms con el dibujo completo
  maxAnim: number; // duración máxima de la animación a velocidad 1 (ms)
  fade: number; // ms del fundido de salida
  pad: number; // margen 0..0.4
  bg: string;
};

function readCfg(): Cfg & { reset: boolean } {
  const q = new URLSearchParams(window.location.search);
  const num = (k: string, d: number, min: number, max: number) => {
    const v = Number(q.get(k));
    return q.has(k) && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
  };
  const e = q.get("e");
  const bg = q.get("bg");
  return {
    event: e && /^[a-z0-9-]{1,32}$/.test(e) ? e : "main",
    hold: num("hold", 4, 0, 120) * 1000,
    maxAnim: num("max", 15, 1, 300) * 1000,
    fade: num("fade", 0.8, 0, 10) * 1000,
    pad: num("pad", 0.08, 0, 0.4),
    bg: bg && /^[0-9a-f]{6}$/i.test(bg) ? `#${bg}` : "#000000",
    reset: q.get("reset") === "1",
  };
}

type Current = { meta: DrawingMeta; tl: Timeline };
type Phase = "idle" | "loading" | "draw" | "hold" | "fade";

type Hud = {
  online: boolean;
  visible: number;
  pending: number;
  current: string | null;
  paused: boolean;
  random: boolean;
  names: boolean;
  speed: number;
  rot: string;
  wave: string;
};

const read = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

export default function PlayerApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState<Hud>({
    online: true,
    visible: 0,
    pending: 0,
    current: null,
    paused: false,
    random: false,
    names: true,
    speed: 1,
    rot: "OFF",
    wave: "OFF",
  });
  const [showHud, setShowHud] = useState(false);
  const [hint, setHint] = useState(true);

  useEffect(() => {
    const cfg = readCfg();
    const K = {
      shown: `dl_shown_${cfg.event}`,
      list: `dl_list_${cfg.event}`,
      settings: `dl_settings_${cfg.event}`,
      random: `dl_random_${cfg.event}`,
    };
    if (cfg.reset) write(K.shown, []);

    // ---------- estado del bucle (fuera de React) ----------
    let items: DrawingMeta[] = read<DrawingMeta[]>(K.list, []);
    let settings: PlayerSettings = { ...DEFAULT_SETTINGS, ...read<Partial<PlayerSettings>>(K.settings, {}) };
    let namesOverride: boolean | null = null; // tecla M; se olvida cuando el admin cambia los ajustes
    let rotOverride: boolean | null = null; // tecla G; ídem
    let random = read<boolean>(K.random, false);
    let shown = new Set<string>(read<string[]>(K.shown, []));
    let lastCreated = -1;
    const sessionStart = Date.now();
    const back: string[] = []; // dibujos ya vistos, para la tecla B
    const recent: string[] = []; // para que el modo aleatorio no repita enseguida
    let forced: DrawingMeta | null = null; // siguiente dibujo pedido con B
    let pushOnFinish = true;
    let current: Current | null = null;
    let phase: Phase = "idle";
    let phaseStart = 0;
    // Giro: "on" gira · "stopping" se apagó y sigue igual hasta volver al ángulo de inicio ·
    // "resting" quieto en el ángulo de inicio · "off" plano
    let rotState: "off" | "on" | "stopping" | "resting" = "off";
    let rotStart = 0; // cuándo empezó a girar (cada dibujo nuevo empieza en el ángulo de inicio)
    let rotStopAt = 0; // segundos de giro en los que vuelve al inicio y se detiene
    let idleSince = 0;
    let frozenT = 0;
    let fadeDur = cfg.fade;
    let online = true;
    let alive = true;

    // reloj que se congela con la pausa
    let pausedAt: number | null = null;
    let pausedTotal = 0;
    const clock = () => (pausedAt ?? performance.now()) - pausedTotal;

    const visibles = () => items.filter((i) => i.status === "visible");
    const showNames = () => namesOverride ?? settings.names;
    const wantRotate = () => rotOverride ?? settings.rotate;

    const updateHud = () => {
      const vis = visibles();
      setHud({
        online,
        visible: vis.length,
        pending: vis.filter((i) => !shown.has(i.id)).length,
        current: current?.meta.name ?? null,
        paused: pausedAt !== null,
        random,
        names: showNames(),
        speed: settings.speed,
        rot:
          (wantRotate()
            ? `ON · ${settings.rotFrom}° → ${settings.rotTo}° · ${settings.rotSeconds} s · profundidad ${Math.round(settings.depth * 100)}%`
            : rotState === "stopping"
              ? "parando (vuelve al ángulo de inicio)"
              : "OFF") + (rotOverride !== null ? " · cambiado con G" : ""),
        wave: settings.wave ? `ON · ancho ${Math.round(settings.waveW * 100)}% · alto ${Math.round(settings.waveH * 100)}%` : "OFF",
      });
    };

    const setRotState = (s: typeof rotState) => {
      if (rotState === s) return;
      rotState = s;
      updateHud();
    };

    /**
     * Ángulo del giro en este instante, o null si el dibujo va plano.
     * Al apagar el giro (G o admin) sigue a la misma velocidad hasta volver al ángulo de inicio y ahí se queda.
     */
    const currentAngle = (now: number): number | null => {
      const { rotFrom, rotTo, rotSeconds } = settings;
      const elapsed = (now - rotStart) / 1000;
      if (wantRotate()) {
        if (rotState === "off" || rotState === "resting") {
          rotStart = now;
          setRotState("on");
          return rotFrom;
        }
        setRotState("on");
      } else if (rotState === "on") {
        const cycle = rotationCycle(rotFrom, rotTo, rotSeconds);
        rotStopAt = cycle > 0 ? Math.ceil(elapsed / cycle - 1e-6) * cycle : 0;
        setRotState("stopping");
      }
      if (rotState === "stopping" && elapsed >= rotStopAt) setRotState("resting");
      if (rotState === "on" || rotState === "stopping") return rotationAngle(rotFrom, rotTo, rotSeconds, elapsed);
      if (rotState === "resting") return rotFrom;
      return null;
    };

    // Cola: sin aleatorio, por orden de llegada (primero lo no visto, luego en bucle).
    // Con aleatorio: lo que llega durante la sesión sale primero; si no, uno al azar sin repetir los últimos.
    const pickNext = (): DrawingMeta | null => {
      const vis = visibles();
      if (!vis.length) return null;
      if (!random) {
        return vis.find((i) => !shown.has(i.id)) ?? vis.find((i) => i.createdAt > lastCreated) ?? vis[0];
      }
      const arrived = vis.find((i) => !shown.has(i.id) && i.createdAt >= sessionStart);
      if (arrived) return arrived;
      const avoid = new Set(recent.slice(-Math.min(5, Math.floor(vis.length / 2))));
      if (current) avoid.add(current.meta.id);
      const pool = vis.filter((i) => !avoid.has(i.id));
      const from = pool.length ? pool : vis;
      return from[Math.floor(Math.random() * from.length)];
    };

    const visibleT = () => {
      if (!current) return 0;
      if (phase === "draw") return Math.min(current.tl.total, clock() - phaseStart);
      if (phase === "fade") return frozenT;
      return current.tl.total;
    };

    const startFade = (dur: number) => {
      frozenT = visibleT();
      phase = "fade";
      phaseStart = clock();
      fadeDur = dur;
    };

    const finishCurrent = () => {
      if (current) {
        const id = current.meta.id;
        shown.add(id);
        lastCreated = current.meta.createdAt;
        if (pushOnFinish) back.push(id);
        recent.push(id);
        if (recent.length > 20) recent.shift();
        if (back.length > 200) back.shift();
        write(K.shown, [...shown]);
      }
      pushOnFinish = true;
      current = null;
      phase = "idle";
      idleSince = performance.now();
      updateHud();
    };

    /** Deja el dibujo actual (fundido corto; en pausa, al instante) para pasar al siguiente. */
    const leave = () => {
      if (!current || phase === "loading") return;
      if (pausedAt !== null) finishCurrent();
      else if (phase !== "fade") startFade(250);
    };

    const loadNext = async () => {
      const next = forced ?? pickNext();
      forced = null;
      if (!next) return;
      phase = "loading";
      try {
        const d = await getDrawing(next.id);
        if (!alive) return;
        const speed = settings.speed;
        current = {
          meta: next,
          tl: buildTimeline(d, { speed: speed > 0 ? speed : 1, maxTotal: cfg.maxAnim / (speed > 0 ? speed : 1) }),
        };
        // velocidad 0 (o en pausa): sale ya el dibujo terminado
        phase = speed === 0 || pausedAt !== null ? "hold" : "draw";
        phaseStart = clock();
        rotStart = phaseStart;
        // dibujo nuevo: si el giro está activo empieza en el ángulo de inicio; si no, sale plano
        rotState = wantRotate() ? "on" : "off";
      } catch {
        // sin datos (offline y sin caché): saltar
        shown.add(next.id);
        lastCreated = next.createdAt;
        phase = "idle";
        idleSince = performance.now();
      }
      updateHud();
    };

    // ---------- sincronización con el servidor ----------
    const prefetch = async () => {
      for (const m of visibles()) {
        if (!alive) return;
        if (peekDrawing(m.id)) continue;
        await getDrawing(m.id).catch(() => {});
      }
    };

    // guarda página, JS y trazos en la caché del Service Worker (para recargar sin wifi)
    const warmed = new Set<string>();
    const warmCache = async () => {
      if (process.env.NODE_ENV !== "production" || !("caches" in window)) return;
      const urls = [
        location.pathname + location.search,
        ...performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .filter((u) => u.includes("/_next/static/")),
        ...visibles().map((m) => `/api/drawings/${m.id}`),
      ].filter((u) => !warmed.has(u));
      if (!urls.length) return;
      const c = await caches.open("dibu-laser-v1");
      for (const u of urls) {
        if (!alive) return;
        if (await c.match(u)) warmed.add(u);
        else await c.add(u).then(() => warmed.add(u), () => {});
      }
    };

    const sync = async () => {
      try {
        const res = await fetchList(cfg.event);
        items = res.items;
        if (res.settings.updatedAt !== settings.updatedAt) {
          // el admin cambió los ajustes: manda el admin sobre las teclas M y G
          namesOverride = null;
          rotOverride = null;
        }
        settings = res.settings;
        online = true;
        warmCache();
        write(K.list, items);
        write(K.settings, settings);
        // limpiar ids que ya no existen
        const ids = new Set(items.map((i) => i.id));
        const before = shown.size;
        shown = new Set([...shown].filter((id) => ids.has(id)));
        if (shown.size !== before) write(K.shown, [...shown]);
        prefetch();
      } catch {
        online = false;
      }
      // moderación: si el dibujo en pantalla se oculta o borra, cortarlo ya
      if (current && phase !== "fade" && phase !== "loading" && !visibles().some((i) => i.id === current!.meta.id)) {
        if (pausedAt !== null) finishCurrent();
        else startFade(300);
      }
      updateHud();
    };
    sync();
    const syncTimer = setInterval(sync, 3000);

    // ---------- render ----------
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let W = 0;
    let H = 0;
    let raf = 0;

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w !== W || h !== H) {
        W = w;
        H = h;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = cfg.bg;
      ctx.fillRect(0, 0, W, H);

      if (phase === "idle") {
        // aunque esté en pausa se carga el siguiente (se muestra terminado y quieto)
        if (performance.now() - idleSince > 300) {
          idleSince = performance.now();
          loadNext();
        }
        return;
      }
      if (!current || phase === "loading") return;

      const now = clock();
      const tl = current.tl;
      let t = tl.total;
      let alpha = 1;
      if (phase === "draw") {
        t = now - phaseStart;
        if (t >= tl.total) {
          t = tl.total;
          phase = "hold";
          phaseStart = now;
        }
      } else if (phase === "hold") {
        if (now - phaseStart >= cfg.hold) startFade(cfg.fade);
      }
      if (phase === "fade") {
        t = frozenT;
        alpha = fadeDur > 0 ? 1 - (now - phaseStart) / fadeDur : 0;
        if (alpha <= 0) {
          finishCurrent();
          return;
        }
      }

      const names = showNames();
      const nameBand = names ? Math.min(W, H) * 0.1 : 0;
      const side = Math.min(W, H - nameBand) * (1 - 2 * cfg.pad);
      const ox = (W - side) / 2;
      const oy = (H - nameBand - side) / 2;
      ctx.globalAlpha = alpha;
      // dónde cae cada punto: plano, o girando en 3D sobre el eje Y (perspectiva + capas)
      const deg = currentAngle(now);
      const flatXf: Xf = { map: (x, y) => [ox + x * side, oy + y * side], width: 1 };
      const base: (i: number) => Xf =
        deg !== null
          ? rotateY({ cx: ox + side / 2, cy: oy + side / 2, side, deg, depth: settings.depth, count: tl.strokes.length })
          : () => flatXf;
      // efecto onda (bandera): desplaza cada punto en vertical antes de colocarlo
      const { wave, waveW, waveH } = settings;
      const secs = now / 1000;
      const xfFor: (i: number) => Xf =
        wave && waveH > 0
          ? (i) => {
              const b = base(i);
              return { map: (x, y) => b.map(x, y + waveOffset(x, secs, waveW, waveH)), width: b.width, dense: true };
            }
          : base;
      drawTimelineAt(ctx, tl, t, side, side, xfFor, deg !== null && Math.cos((deg * Math.PI) / 180) < 0);

      if (names) {
        const fs = Math.max(14, Math.min(W, H) * 0.04);
        ctx.font = `600 ${fs}px ui-rounded, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(255,255,255,0.75)";
        ctx.fillText(current.meta.name, W / 2, H - nameBand / 2 - Math.min(W, H) * cfg.pad * 0.5);
      }
    };
    raf = requestAnimationFrame(frame);

    // ---------- teclado ----------
    const togglePause = () => {
      if (pausedAt === null) pausedAt = performance.now();
      else {
        pausedTotal += performance.now() - pausedAt;
        pausedAt = null;
      }
    };
    const goBack = () => {
      // el último visto que siga visible
      let prev: DrawingMeta | undefined;
      while (back.length && !prev) {
        const id = back.pop()!;
        prev = visibles().find((i) => i.id === id && i.id !== current?.meta.id);
      }
      if (!prev) return;
      forced = prev;
      if (current && phase !== "loading") {
        pushOnFinish = false; // el que dejamos no entra en el historial de "atrás"
        leave();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === " " || e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) togglePause();
      } else if (k === "n") leave();
      else if (k === "b") goBack();
      else if (k === "m" && !e.repeat) namesOverride = !showNames();
      else if (k === "g" && !e.repeat) rotOverride = !wantRotate();
      else if (k === "r" && !e.repeat) {
        random = !random;
        write(K.random, random);
      } else if (k === "h") setShowHud((v) => !v);
      else if (k === "f") {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
      } else return;
      updateHud();
    };
    window.addEventListener("keydown", onKey);
    const hintTimer = setTimeout(() => setHint(false), 4000);

    // caché offline (solo en producción; en dev el SW molestaría con HMR)
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      clearInterval(syncTimer);
      clearTimeout(hintTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const on = (v: boolean) => (v ? "ON" : "OFF");

  return (
    <main className={`${s.app} ${showHud ? s.withHud : ""}`} onDoubleClick={() => setShowHud((v) => !v)}>
      <canvas ref={canvasRef} className={s.canvas} />
      {hint && !showHud && <div className={s.hint}>H: panel · Espacio: pausa · F: pantalla completa</div>}
      {showHud && (
        <aside className={s.hud}>
          <strong>dibu_laser · player</strong>
          <span className={hud.online ? s.ok : s.off}>{hud.online ? "● en línea" : "● sin conexión (usando caché)"}</span>
          <span>
            {hud.visible} visibles · {hud.pending} sin ver
          </span>
          <span>Ahora: {hud.current ?? "—"}</span>
          <span>
            {hud.paused ? "⏸ En pausa" : "▶ Reproduciendo"} · Aleatorio {on(hud.random)} · Nombre {on(hud.names)} · Velocidad{" "}
            {hud.speed === 0 ? "0 (sin animación)" : `${hud.speed}×`}
          </span>
          <span>Rotación 3D: {hud.rot}</span>
          <span>Onda: {hud.wave}</span>
          <hr />
          <span>Espacio pausa · B anterior · N siguiente · M nombre · R aleatorio · G giro · H panel · F pantalla completa</span>
          <span className={s.small}>
            Velocidad y nombre por defecto: desde el admin. URL: ?hold=4&amp;max=15&amp;fade=0.8&amp;pad=0.08&amp;bg=000000&amp;e=main&amp;reset=1
          </span>
        </aside>
      )}
    </main>
  );
}
