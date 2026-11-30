import { DEFAULT_EVENT, DEFAULT_SETTINGS, SPEED_MAX, type PlayerSettings, type Point, type Stroke } from "./types";

/** Completa y limita unos ajustes (lo que falte o sea inválido queda en su valor por defecto). */
export function cleanSettings(v: unknown, base: PlayerSettings = DEFAULT_SETTINGS): PlayerSettings {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const speed =
    typeof o.speed === "number" && Number.isFinite(o.speed)
      ? Math.round(Math.min(SPEED_MAX, Math.max(0, o.speed)) * 100) / 100
      : base.speed;
  const names = typeof o.names === "boolean" ? o.names : base.names;
  const updatedAt = typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : base.updatedAt;
  return { speed, names, updatedAt };
}

export const LIMITS = {
  nameMax: 30,
  strokesMax: 400,
  pointsMax: 20000,
};

const HEX = /^#[0-9a-f]{6}$/i;
const EVENT = /^[a-z0-9-]{1,32}$/;

export function parseEvent(v: unknown): string {
  return typeof v === "string" && EVENT.test(v) ? v : DEFAULT_EVENT;
}

export function cleanName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const n = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, LIMITS.nameMax);
  return n.length > 0 ? n : null;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export function cleanStrokes(v: unknown): Stroke[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > LIMITS.strokesMax) return null;
  let total = 0;
  const out: Stroke[] = [];
  for (const s of v) {
    if (!s || typeof s !== "object") return null;
    const { color, size, points, rainbow } = s as Record<string, unknown>;
    if (typeof color !== "string" || !HEX.test(color)) return null;
    let rb: Stroke["rainbow"];
    if (rainbow !== undefined) {
      if (!rainbow || typeof rainbow !== "object") return null;
      const { h0, k } = rainbow as Record<string, unknown>;
      if (typeof h0 !== "number" || !Number.isFinite(h0) || typeof k !== "number" || !Number.isFinite(k)) return null;
      rb = { h0: Math.round((((h0 % 360) + 360) % 360) * 100) / 100, k: Math.round(Math.min(5000, Math.max(0, k))) };
    }
    if (typeof size !== "number" || !Number.isFinite(size)) return null;
    if (!Array.isArray(points) || points.length === 0) return null;
    total += points.length;
    if (total > LIMITS.pointsMax) return null;
    const pts: Point[] = [];
    for (const p of points) {
      if (!Array.isArray(p) || p.length < 3) return null;
      const [x, y, t] = p;
      if (![x, y, t].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
      pts.push([r4(clamp01(x)), r4(clamp01(y)), Math.max(0, Math.round(t))]);
    }
    out.push({
      color: color.toLowerCase(),
      size: r4(Math.min(0.2, Math.max(0.001, size))),
      points: pts,
      ...(rb ? { rainbow: rb } : {}),
    });
  }
  return out;
}
