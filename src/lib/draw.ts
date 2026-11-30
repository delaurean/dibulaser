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

// ---------- Pincel arcoíris ----------

/** Grados de tono por ancho de lienzo recorrido: 720 = el arcoíris entero cada medio ancho. */
export const RAINBOW_K = 720;

/** Color de un tono (saturación total, luminosidad 55%: vivo, bueno para láser). */
export function hueToHex(hue: number, sat = 1, light = 0.55): string {
  const h = ((hue % 360) + 360) % 360;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

type XY = [number, number];

/** Puntos densos a lo largo de la misma curva suave que dibuja strokePath (coordenadas 0..1). */
export function sampleCurve(pts: Point[], step = 0.003): XY[] {
  if (pts.length === 1) return [[pts[0][0], pts[0][1]]];
  const out: XY[] = [[pts[0][0], pts[0][1]]];
  let ax = pts[0][0];
  let ay = pts[0][1];
  const quad = (cx: number, cy: number, bx: number, by: number) => {
    const len = Math.hypot(cx - ax, cy - ay) + Math.hypot(bx - cx, by - cy);
    const n = Math.max(1, Math.ceil(len / step));
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      const u = 1 - t;
      out.push([u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by]);
    }
    ax = bx;
    ay = by;
  };
  for (let i = 1; i < pts.length - 1; i++) {
    quad(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  }
  const last = pts[pts.length - 1];
  quad((ax + last[0]) / 2, (ay + last[1]) / 2, last[0], last[1]); // tramo final recto
  return out;
}

/** Largo del trazo (en anchos de lienzo), medido igual que el color: para continuar el arcoíris. */
export function strokeLength(pts: Point[]): number {
  const smp = sampleCurve(pts);
  let d = 0;
  for (let i = 1; i < smp.length; i++) d += Math.hypot(smp[i][0] - smp[i - 1][0], smp[i][1] - smp[i - 1][1]);
  return d;
}

type Chunk = { color: string; xy: XY[] };

/** Trozos del trazo con su color; cada trozo cubre como mucho `deg` grados de tono. */
export function rainbowChunks(s: Stroke, pts: Point[], deg: number): Chunk[] {
  const { h0, k } = s.rainbow!;
  const smp = sampleCurve(pts);
  if (smp.length === 1) return [{ color: hueToHex(h0), xy: smp }];
  const chunks: Chunk[] = [];
  let cur: XY[] = [smp[0]];
  let dist = 0;
  let startHue = h0;
  for (let i = 1; i < smp.length; i++) {
    dist += Math.hypot(smp[i][0] - smp[i - 1][0], smp[i][1] - smp[i - 1][1]);
    cur.push(smp[i]);
    const hue = h0 + k * dist;
    if (hue - startHue >= deg || i === smp.length - 1) {
      chunks.push({ color: hueToHex((startHue + hue) / 2), xy: cur });
      cur = [smp[i]];
      startHue = hue;
    }
  }
  return chunks;
}

// los trazos terminados no cambian: se calculan una vez por trazo
const chunkCache = new WeakMap<Point[], Chunk[]>();

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number, pts = s.points) {
  if (!pts.length) return;
  ctx.lineWidth = Math.max(1, s.size * w);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (s.rainbow) {
    let chunks = pts === s.points ? chunkCache.get(pts) : undefined;
    if (!chunks) {
      chunks = rainbowChunks(s, pts, 4);
      if (pts === s.points) chunkCache.set(pts, chunks);
    }
    for (const c of chunks) {
      ctx.strokeStyle = c.color;
      ctx.beginPath();
      ctx.moveTo(c.xy[0][0] * w, c.xy[0][1] * h);
      if (c.xy.length === 1) ctx.lineTo(c.xy[0][0] * w + 0.01, c.xy[0][1] * h);
      for (let i = 1; i < c.xy.length; i++) ctx.lineTo(c.xy[i][0] * w, c.xy[i][1] * h);
      ctx.stroke();
    }
    return;
  }
  ctx.strokeStyle = s.color;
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
  const f = (n: number) => (n * size).toFixed(1);
  const attrs = (s: { size: number }, color: string) =>
    `fill="none" stroke="${color}" stroke-width="${(s.size * size).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"`;
  const paths = d.strokes
    .map((s) => {
      if (!s.rainbow) return `<path d="${svgPath(s.points, size)}" ${attrs(s, s.color)}/>`;
      // arcoíris: un tramo por cada ~10° de tono, cada uno con su color
      return rainbowChunks(s, s.points, 10)
        .map((c) => {
          const dd = c.xy.length === 1 ? `M${f(c.xy[0][0])} ${f(c.xy[0][1])}h0.01` : "M" + c.xy.map(([x, y]) => `${f(x)} ${f(y)}`).join("L");
          return `<path d="${dd}" ${attrs(s, c.color)}/>`;
        })
        .join("\n  ");
    })
    .join("\n  ");
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>\n  ` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">\n  ${bg}${paths}\n</svg>\n`;
}
