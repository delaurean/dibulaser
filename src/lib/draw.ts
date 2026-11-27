// Geometría y renderizado compartidos entre emisor, admin, player y export SVG.
import type { Drawing, Point, Stroke } from "./types";

/** Ramer–Douglas–Peucker: reduce puntos manteniendo la forma (eps en unidades normalizadas). */
export function simplify(points: Point[], eps: number): Point[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > eps && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Traza un trazo suave (curvas cuadráticas por puntos medios) en un contexto canvas. */
export function strokePath(ctx: CanvasRenderingContext2D, pts: Point[], w: number, h: number) {
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.moveTo(pts[0][0] * w, pts[0][1] * h);
    ctx.lineTo(pts[0][0] * w + 0.01, pts[0][1] * h);
    return;
  }
  ctx.moveTo(pts[0][0] * w, pts[0][1] * h);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = ((pts[i][0] + pts[i + 1][0]) / 2) * w;
    const my = ((pts[i][1] + pts[i + 1][1]) / 2) * h;
    ctx.quadraticCurveTo(pts[i][0] * w, pts[i][1] * h, mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0] * w, last[1] * h);
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number, pts = s.points) {
  if (!pts.length) return;
  ctx.strokeStyle = s.color;
  ctx.lineWidth = Math.max(1, s.size * w);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  strokePath(ctx, pts, w, h);
  ctx.stroke();
}

export function drawAll(ctx: CanvasRenderingContext2D, strokes: Stroke[], w: number, h: number) {
  for (const s of strokes) drawStroke(ctx, s, w, h);
}

// ---------- Reproducción "se dibuja solo" ----------

export type Timeline = { strokes: Stroke[]; total: number };

/**
 * Convierte los tiempos reales en una línea de tiempo de reproducción:
 * respeta el ritmo de cada trazo, acorta las pausas largas y limita la duración total.
 */
export function buildTimeline(
  d: Pick<Drawing, "strokes">,
  opts: { maxGap?: number; maxTotal?: number; speed?: number } = {},
): Timeline {
  const { maxGap = 250, maxTotal = 15000, speed = 1 } = opts;
  let clock = 0;
  let prevEnd: number | null = null;
  const out: Stroke[] = [];
  for (const s of d.strokes) {
    const t0 = s.points[0][2];
    if (prevEnd !== null) clock += Math.min(maxGap, Math.max(0, t0 - prevEnd));
    const pts: Point[] = s.points.map((p) => [p[0], p[1], clock + (p[2] - t0)]);
    const dur = pts[pts.length - 1][2] - clock;
    // trazos de un toque: mínimo 60ms para que se vean aparecer
    if (dur < 60) pts[pts.length - 1][2] = clock + 60;
    clock = pts[pts.length - 1][2];
    prevEnd = s.points[s.points.length - 1][2];
    out.push({ ...s, points: pts });
  }
  let total = clock / speed;
  const scale = total > maxTotal ? maxTotal / total : 1;
  const k = scale / speed;
  for (const s of out) for (const p of s.points) p[2] *= k;
  total = clock * k;
  return { strokes: out, total };
}

/** Dibuja el estado de la línea de tiempo en el instante `t` (ms). */
export function drawTimelineAt(ctx: CanvasRenderingContext2D, tl: Timeline, t: number, w: number, h: number) {
  for (const s of tl.strokes) {
    const pts = s.points;
    if (pts[0][2] > t) break;
    if (pts[pts.length - 1][2] <= t) {
      drawStroke(ctx, s, w, h);
      continue;
    }
    // trazo en curso: puntos hasta t + punto interpolado
    let i = 1;
    while (i < pts.length && pts[i][2] <= t) i++;
    const partial = pts.slice(0, i);
    const a = pts[i - 1];
    const b = pts[i];
    const f = (t - a[2]) / Math.max(1, b[2] - a[2]);
    partial.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, t]);
    drawStroke(ctx, s, w, h, partial);
    break;
  }
}

// ---------- Export SVG ----------

function svgPath(pts: Point[], size: number): string {
  const f = (n: number) => (n * size).toFixed(1);
  if (pts.length === 1) return `M${f(pts[0][0])} ${f(pts[0][1])}h0.01`;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${f(pts[i][0])} ${f(pts[i][1])} ${f(mx)} ${f(my)}`;
  }
  const last = pts[pts.length - 1];
  return d + `L${f(last[0])} ${f(last[1])}`;
}

export function toSVG(d: Pick<Drawing, "strokes">, opts: { size?: number; background?: string | null } = {}): string {
  const { size = 1000, background = null } = opts;
  const paths = d.strokes
    .map(
      (s) =>
        `<path d="${svgPath(s.points, size)}" fill="none" stroke="${s.color}" stroke-width="${(s.size * size).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join("\n  ");
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>\n  ` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">\n  ${bg}${paths}\n</svg>\n`;
}
