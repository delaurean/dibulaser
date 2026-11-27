"use client";

import { useEffect, useRef, useState } from "react";
import { buildTimeline, drawTimelineAt, type Timeline } from "@/lib/draw";
import { fetchList, getDrawing, peekDrawing } from "@/lib/client";
import type { DrawingMeta } from "@/lib/types";
import s from "./PlayerApp.module.css";

type Cfg = {
  event: string;
  hold: number; // ms con el dibujo completo
  speed: number; // multiplicador de la animación
  maxAnim: number; // duración máxima de la animación (ms)
  fade: number; // ms del fundido de salida
  names: boolean;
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
    speed: num("speed", 1, 0.1, 20),
    maxAnim: num("max", 15, 1, 300) * 1000,
    fade: num("fade", 0.8, 0, 10) * 1000,
    names: q.get("names") !== "0",
    pad: num("pad", 0.08, 0, 0.4),
    bg: bg && /^[0-9a-f]{6}$/i.test(bg) ? `#${bg}` : "#000000",
    reset: q.get("reset") === "1",
  };
}

type Current = { meta: DrawingMeta; tl: Timeline };
type Phase = "idle" | "loading" | "draw" | "hold" | "fade";

type Hud = { online: boolean; visible: number; pending: number; current: string | null };

export default function PlayerApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState<Hud>({ online: true, visible: 0, pending: 0, current: null });
  const [showHud, setShowHud] = useState(false);
  const [hint, setHint] = useState(true);

  useEffect(() => {
    const cfg = readCfg();
    const shownKey = `dl_shown_${cfg.event}`;
    const listKey = `dl_list_${cfg.event}`;

    // ---------- estado del bucle (fuera de React) ----------
    let items: DrawingMeta[] = [];
    let shown = new Set<string>();
    let lastCreated = -1;
    let current: Current | null = null;
    let phase: Phase = "idle";
    let phaseStart = 0;
    let frozenT = 0;
    let fadeDur = cfg.fade;
    let online = true;
    let alive = true;

    try {
      if (cfg.reset) localStorage.removeItem(shownKey);
      shown = new Set(JSON.parse(localStorage.getItem(shownKey) || "[]"));
      items = JSON.parse(localStorage.getItem(listKey) || "[]");
    } catch {}

    const saveShown = () => {
      try {
        localStorage.setItem(shownKey, JSON.stringify([...shown]));
      } catch {}
    };

    const visibles = () => items.filter((i) => i.status === "visible");

    const updateHud = () =>
      setHud({
        online,
        visible: visibles().length,
        pending: visibles().filter((i) => !shown.has(i.id)).length,
        current: current?.meta.name ?? null,
      });

    // cola por orden de llegada: primero lo no mostrado, luego bucle
    const pickNext = (): DrawingMeta | null => {
      const vis = visibles();
      if (!vis.length) return null;
      return vis.find((i) => !shown.has(i.id)) ?? vis.find((i) => i.createdAt > lastCreated) ?? vis[0];
    };

    const startFade = (now: number, dur: number) => {
      phase = "fade";
      phaseStart = now;
      fadeDur = dur;
    };

    const loadNext = async (now: number) => {
      const next = pickNext();
      if (!next) return;
      phase = "loading";
      try {
        const d = await getDrawing(next.id);
        if (!alive) return;
        current = { meta: next, tl: buildTimeline(d, { speed: cfg.speed, maxTotal: cfg.maxAnim }) };
        phase = "draw";
        phaseStart = performance.now();
      } catch {
        // sin datos (offline y sin caché): saltar
        shown.add(next.id);
        lastCreated = next.createdAt;
        phase = "idle";
        phaseStart = now;
      }
      updateHud();
    };

    const finishCurrent = () => {
      if (current) {
        shown.add(current.meta.id);
        lastCreated = current.meta.createdAt;
        saveShown();
      }
      current = null;
      phase = "idle";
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
        items = await fetchList(cfg.event);
        online = true;
        warmCache();
        try {
          localStorage.setItem(listKey, JSON.stringify(items));
        } catch {}
        // limpiar ids que ya no existen
        const ids = new Set(items.map((i) => i.id));
        const before = shown.size;
        shown = new Set([...shown].filter((id) => ids.has(id)));
        if (shown.size !== before) saveShown();
        prefetch();
      } catch {
        online = false;
      }
      // moderación: si el dibujo en pantalla se oculta o borra, cortarlo ya
      if (current && phase !== "fade" && !visibles().some((i) => i.id === current!.meta.id)) {
        frozenT = phase === "draw" ? performance.now() - phaseStart : current.tl.total;
        startFade(performance.now(), 300);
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

    const frame = (now: number) => {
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
        if (now - phaseStart > 300) {
          phaseStart = now;
          loadNext(now);
        }
        return;
      }
      if (!current || phase === "loading") return;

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
        if (now - phaseStart >= cfg.hold) {
          frozenT = tl.total;
          startFade(now, cfg.fade);
        }
      }
      if (phase === "fade") {
        t = frozenT;
        alpha = fadeDur > 0 ? 1 - (now - phaseStart) / fadeDur : 0;
        if (alpha <= 0) {
          finishCurrent();
          return;
        }
      }

      const nameBand = cfg.names ? Math.min(W, H) * 0.1 : 0;
      const side = Math.min(W, H - nameBand) * (1 - 2 * cfg.pad);
      const ox = (W - side) / 2;
      const oy = (H - nameBand - side) / 2;
      ctx.globalAlpha = alpha;
      ctx.save();
      ctx.translate(ox, oy);
      drawTimelineAt(ctx, tl, t, side, side);
      ctx.restore();

      if (cfg.names) {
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
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "h") setShowHud((v) => !v);
      if (k === "f") {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
      }
      if (k === "n" && current && phase !== "fade") {
        frozenT = phase === "draw" ? performance.now() - phaseStart : current.tl.total;
        startFade(performance.now(), 250);
      }
      if (k === "r") {
        shown.clear();
        lastCreated = -1;
        saveShown();
        updateHud();
      }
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

  return (
    <main className={`${s.app} ${showHud ? s.withHud : ""}`} onDoubleClick={() => setShowHud((v) => !v)}>
      <canvas ref={canvasRef} className={s.canvas} />
      {hint && !showHud && <div className={s.hint}>H: panel · F: pantalla completa</div>}
      {showHud && (
        <aside className={s.hud}>
          <strong>dibu_laser · player</strong>
          <span className={hud.online ? s.ok : s.off}>{hud.online ? "● en línea" : "● sin conexión (usando caché)"}</span>
          <span>
            {hud.visible} visibles · {hud.pending} en cola
          </span>
          <span>Ahora: {hud.current ?? "—"}</span>
          <hr />
          <span>H panel · F pantalla completa · N siguiente · R reiniciar cola</span>
          <span className={s.small}>
            URL: ?hold=4&amp;speed=1&amp;max=15&amp;fade=0.8&amp;names=1&amp;pad=0.08&amp;bg=000000&amp;e=main&amp;reset=1
          </span>
        </aside>
      )}
    </main>
  );
}
