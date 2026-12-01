"use client";

import { useEffect, useRef } from "react";
import { buildTimeline, drawTimelineAt, frameXf, rotationAngle, rotationSeconds, type Timeline } from "@/lib/draw";
import { getDrawing } from "@/lib/client";
import type { DrawingMeta, PlayerSettings } from "@/lib/types";

type Look = Omit<PlayerSettings, "updatedAt">;

const HOLD = 2000; // ms con el dibujo terminado
const FADE = 400;
const PAD = 0.06;

/**
 * Mini player del admin: va pasando los dibujos visibles (los más nuevos primero) con los
 * ajustes que estás tocando, al instante (sin esperar a que se guarden).
 */
export default function Preview({ items, look }: { items: DrawingMeta[]; look: Look }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lookRef = useRef(look);
  const itemsRef = useRef(items);
  useEffect(() => {
    lookRef.current = look;
  }, [look]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    const c = canvasRef.current!;
    const ctx = c.getContext("2d")!;
    let raf = 0;
    let alive = true;
    let idx = -1;
    let cur: { meta: DrawingMeta; tl: Timeline } | null = null;
    let phase: "idle" | "loading" | "draw" | "hold" | "fade" = "idle";
    let drawStart = 0;
    let phaseStart = 0;
    let frozenT = 0;
    let idleSince = 0;

    const next = async () => {
      const list = itemsRef.current;
      if (!list.length) return;
      idx = (idx + 1) % list.length;
      const meta = list[idx];
      phase = "loading";
      try {
        const d = await getDrawing(meta.id);
        if (!alive) return;
        const sp = lookRef.current.speed;
        const k = sp > 0 ? sp : 1;
        cur = { meta, tl: buildTimeline(d, { speed: k, maxTotal: 15000 / k }) };
        drawStart = phaseStart = performance.now();
        phase = sp === 0 ? "hold" : "draw";
      } catch {
        phase = "idle";
        idleSince = performance.now();
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const size = c.clientWidth;
      if (c.width !== Math.round(size * dpr)) {
        c.width = c.height = Math.round(size * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, size, size);

      if (phase === "idle") {
        if (now - idleSince > 300) {
          idleSince = now;
          next();
        }
        return;
      }
      if (!cur || phase === "loading") return;

      const s = lookRef.current;
      const tl = cur.tl;
      let t = tl.total;
      let alpha = 1;
      if (phase === "draw") {
        t = now - phaseStart;
        if (t >= tl.total) {
          t = tl.total;
          phase = "hold";
          phaseStart = now;
        }
      } else if (phase === "hold" && now - phaseStart >= HOLD) {
        frozenT = tl.total;
        phase = "fade";
        phaseStart = now;
      }
      if (phase === "fade") {
        t = frozenT;
        alpha = 1 - (now - phaseStart) / FADE;
        if (alpha <= 0) {
          cur = null;
          phase = "idle";
          idleSince = now;
          return;
        }
      }

      const nameBand = s.names ? size * 0.12 : 0;
      const side = Math.min(size, size - nameBand) * (1 - 2 * PAD);
      const ox = (size - side) / 2;
      const oy = (size - nameBand - side) / 2;
      const deg = s.rotate ? rotationAngle(s.rotFrom, s.rotTo, rotationSeconds(s.rotFrom, s.rotTo, s.rotSpeed), (now - drawStart) / 1000) : null;
      const { xfFor, backToFront } = frameXf({
        ox,
        oy,
        side,
        deg,
        depth: s.depth,
        count: tl.strokes.length,
        wave: s.wave,
        waveW: s.waveW,
        waveH: s.waveH,
        secs: now / 1000,
      });
      ctx.globalAlpha = alpha;
      drawTimelineAt(ctx, tl, t, side, side, xfFor, backToFront);

      if (s.names) {
        ctx.font = `600 ${Math.max(11, size * 0.05)}px ui-rounded, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(255,255,255,0.75)";
        ctx.fillText(cur.meta.name, size / 2, size - nameBand / 2 - size * PAD * 0.5);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Preview del player"
      style={{ width: "100%", aspectRatio: "1", display: "block", background: "#000", borderRadius: 10, border: "1px solid #222" }}
    />
  );
}
