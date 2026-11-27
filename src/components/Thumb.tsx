"use client";

import { useEffect, useRef, useState } from "react";
import { buildTimeline, drawAll, drawTimelineAt } from "@/lib/draw";
import { getDrawing } from "@/lib/client";
import type { Drawing } from "@/lib/types";

function setup(c: HTMLCanvasElement, px: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = c.height = Math.round(px * dpr);
  const ctx = c.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Miniatura estática de un dibujo. */
export function Thumb({ id, size }: { id: string; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    getDrawing(id)
      .then((d) => {
        if (!alive || !ref.current) return;
        const ctx = setup(ref.current, size);
        ctx.clearRect(0, 0, size, size);
        drawAll(ctx, d.strokes, size, size);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, size]);
  return (
    <canvas
      ref={ref}
      style={{ width: "100%", aspectRatio: "1", display: "block", background: "#000", opacity: failed ? 0.3 : 1 }}
    />
  );
}

/** Reproducción en bucle "se dibuja solo". */
export function Replay({ drawing, size }: { drawing: Drawing; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = setup(c, size);
    const tl = buildTimeline(drawing, { maxTotal: 12000 });
    const hold = 1500;
    let start = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      let t = now - start;
      if (t > tl.total + hold) {
        start = now;
        t = 0;
      }
      ctx.clearRect(0, 0, size, size);
      drawTimelineAt(ctx, tl, t, size, size);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [drawing, size]);
  return <canvas ref={ref} style={{ width: "100%", aspectRatio: "1", display: "block", background: "#000" }} />;
}
