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

/**
 * Cómo pasar coordenadas 0..1 del dibujo a píxeles, y cuánto escalar el grosor.
 * Sin Xf se dibuja plano: (x, y) → (x·w, y·h).
 */
export type Xf = {
  map: (x: number, y: number) => [number, number];
  width: number;
  /** true cuando la transformación dobla las líneas (onda): hay que trazar con puntos densos */
  dense?: boolean;
};

/**
 * Efecto bandera: cuánto se desplaza en vertical un punto en la posición x (0..1) en el instante t (s).
 * Sujeta a la izquierda como un mástil: ondea más cuanto más a la derecha.
 * width/height van de 0 a 1 (olas cortas → largas, nada → mucho).
 */
export function waveOffset(x: number, t: number, width: number, height: number): number {
  if (height <= 0) return 0;
  const lambda = 0.15 + width * 1.35; // largo de una ola, en anchos de lienzo
  const amp = height * 0.12;
  const phase = (2 * Math.PI * x) / lambda - (2 * Math.PI * t) / 1.6; // una ola cada 1,6 s
  return amp * (0.2 + 0.8 * x) * Math.sin(phase);
}

const flat = (w: number, h: number) => (x: number, y: number): [number, number] => [x * w, y * h];

/** Traza un trazo suave (curvas cuadráticas por puntos medios) en un contexto canvas. */
export function strokePath(ctx: CanvasRenderingContext2D, pts: Point[], w: number, h: number, xf?: Xf) {
  const P = xf?.map ?? flat(w, h);
  ctx.beginPath();
  const [x0, y0] = P(pts[0][0], pts[0][1]);
  ctx.moveTo(x0, y0);
  if (pts.length === 1) {
    ctx.lineTo(x0 + 0.01, y0);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const [cx, cy] = P(pts[i][0], pts[i][1]);
    const [mx, my] = P((pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    ctx.quadraticCurveTo(cx, cy, mx, my);
  }
  const last = pts[pts.length - 1];
  const [lx, ly] = P(last[0], last[1]);
  ctx.lineTo(lx, ly);
}

// ---------- Rotación 3D (eje Y) ----------

/**
 * Ángulo (grados) tras `elapsed` segundos. Si de inicio a final hay vueltas enteras
 * (0→360, −360→360…) gira sin parar; si no (−40→40, 0→180…) va y vuelve con suavidad.
 */
export function rotationAngle(from: number, to: number, seconds: number, elapsed: number): number {
  const span = to - from;
  if (span === 0 || seconds <= 0) return from;
  const p = elapsed / seconds;
  if (Math.abs(span) % 360 === 0) return from + span * (p % 1);
  const ph = p % 2;
  const f = ph < 1 ? ph : 2 - ph;
  return from + (span * (1 - Math.cos(Math.PI * f))) / 2;
}

/**
 * Cómo colocar cada trazo en un fotograma: plano o girando (eje Y, perspectiva, capas)
 * y, encima, la onda tipo bandera. Lo usan el player y el Preview del admin.
 */
export function frameXf(o: {
  ox: number;
  oy: number;
  side: number;
  /** ángulo del giro, o null si va plano */
  deg: number | null;
  depth: number;
  count: number;
  wave: boolean;
  waveW: number;
  waveH: number;
  /** segundos (reloj del player) para animar la onda */
  secs: number;
}): { xfFor: (i: number) => Xf; backToFront: boolean } {
  const flatXf: Xf = { map: (x, y) => [o.ox + x * o.side, o.oy + y * o.side], width: 1 };
  const base: (i: number) => Xf =
    o.deg !== null
      ? rotateY({ cx: o.ox + o.side / 2, cy: o.oy + o.side / 2, side: o.side, deg: o.deg, depth: o.depth, count: o.count })
      : () => flatXf;
  const xfFor: (i: number) => Xf =
    o.wave && o.waveH > 0
      ? (i) => {
          const b = base(i);
          return { map: (x, y) => b.map(x, y + waveOffset(x, o.secs, o.waveW, o.waveH)), width: b.width, dense: true };
        }
      : base;
  return { xfFor, backToFront: o.deg !== null && Math.cos((o.deg * Math.PI) / 180) < 0 };
}

/** Segundos que tarda en ir del ángulo de inicio al final a `speed` grados por segundo (0 = quieto). */
export function rotationSeconds(from: number, to: number, speed: number): number {
  return speed > 0 ? Math.abs(to - from) / speed : 0;
}

/** Cada cuántos segundos el giro vuelve al ángulo de inicio (0 = nunca se mueve). */
export function rotationCycle(from: number, to: number, seconds: number): number {
  const span = to - from;
  if (span === 0 || seconds <= 0) return 0;
  return Math.abs(span) % 360 === 0 ? seconds : seconds * 2;
}

/**
 * Proyección con perspectiva de un dibujo girando sobre el eje vertical (Y).
 * Cada trazo i de `count` flota a una profundidad distinta (el primero al fondo, el último delante),
 * pero a 0° todas las capas coinciden exactamente con el dibujo plano.
 */
export function rotateY(o: { cx: number; cy: number; side: number; deg: number; depth: number; count: number }): (i: number) => Xf {
  const th = (o.deg * Math.PI) / 180;
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const D = o.side * 2.5; // distancia de la cámara
  const spread = o.depth * o.side * 0.6;
  return (i) => {
    const z = o.count > 1 ? (i / (o.count - 1) - 0.5) * spread : 0;
    const k = (D - z) / D; // compensa la perspectiva para que de frente encaje
    return {
      map: (x, y) => {
        const X = (x - 0.5) * o.side * k;
        const Y = (y - 0.5) * o.side * k;
        const Xr = X * cos + z * sin;
        const Zr = -X * sin + z * cos;
        const p = D / (D - Zr);
        return [o.cx + Xr * p, o.cy + Y * p];
      },
      width: (k * D) / (D - z * cos),
    };
  };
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
const sampleCache = new WeakMap<Point[], XY[]>();

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number, pts = s.points, xf?: Xf) {
  if (!pts.length) return;
  ctx.lineWidth = Math.max(1, s.size * w * (xf?.width ?? 1));
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (s.rainbow) {
    // el color se calcula sobre el dibujo plano (no cambia al girar) y luego se proyecta
    let chunks = pts === s.points ? chunkCache.get(pts) : undefined;
    if (!chunks) {
      chunks = rainbowChunks(s, pts, 4);
      if (pts === s.points) chunkCache.set(pts, chunks);
    }
    const P = xf?.map ?? flat(w, h);
    for (const c of chunks) {
      ctx.strokeStyle = c.color;
      ctx.beginPath();
      const [x0, y0] = P(c.xy[0][0], c.xy[0][1]);
      ctx.moveTo(x0, y0);
      if (c.xy.length === 1) ctx.lineTo(x0 + 0.01, y0);
      for (let i = 1; i < c.xy.length; i++) {
        const [x, y] = P(c.xy[i][0], c.xy[i][1]);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    return;
  }
  ctx.strokeStyle = s.color;
  if (xf?.dense) {
    // la onda dobla las rectas: se traza la curva con muchos puntos
    let smp = pts === s.points ? sampleCache.get(pts) : undefined;
    if (!smp) {
      smp = sampleCurve(pts);
      if (pts === s.points) sampleCache.set(pts, smp);
    }
    ctx.beginPath();
    const [x0, y0] = xf.map(smp[0][0], smp[0][1]);
    ctx.moveTo(x0, y0);
    if (smp.length === 1) ctx.lineTo(x0 + 0.01, y0);
    for (let i = 1; i < smp.length; i++) {
      const [x, y] = xf.map(smp[i][0], smp[i][1]);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
    return;
  }
  strokePath(ctx, pts, w, h, xf);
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
/**
 * Dibuja el estado de la línea de tiempo en el instante `t` (ms).
 * Opcional: `xfFor(i)` proyecta cada trazo (rotación 3D) y `backToFront` invierte el orden
 * de pintado (cuando el dibujo se ve por detrás, los primeros trazos quedan delante).
 */
export function drawTimelineAt(
  ctx: CanvasRenderingContext2D,
  tl: Timeline,
  t: number,
  w: number,
  h: number,
  xfFor?: (i: number) => Xf,
  backToFront = false,
) {
  const visible: { i: number; s: Stroke; pts: Point[] }[] = [];
  for (let i = 0; i < tl.strokes.length; i++) {
    const s = tl.strokes[i];
    const pts = s.points;
    if (pts[0][2] > t) break;
    if (pts[pts.length - 1][2] <= t) {
      visible.push({ i, s, pts });
      continue;
    }
    // trazo en curso: puntos hasta t + punto interpolado
    let j = 1;
    while (j < pts.length && pts[j][2] <= t) j++;
    const partial = pts.slice(0, j);
    const a = pts[j - 1];
    const b = pts[j];
    const f = (t - a[2]) / Math.max(1, b[2] - a[2]);
    partial.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, t]);
    visible.push({ i, s, pts: partial });
    break;
  }
  if (backToFront) visible.reverse();
  for (const v of visible) drawStroke(ctx, v.s, w, h, v.pts, xfFor?.(v.i));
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
