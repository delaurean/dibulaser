"use client";
import { DEFAULT_SETTINGS, type Drawing, type DrawingMeta, type PlayerSettings, type Status } from "./types";

/** Error de una petición con su código HTTP (401 = falta iniciar sesión en el admin). */
export class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`Error ${status}`);
    this.status = status;
  }
}

const cache = new Map<string, Drawing>();
const pending = new Map<string, Promise<Drawing>>();

export type ListResult = { items: DrawingMeta[]; settings: PlayerSettings };

export async function fetchList(event: string): Promise<ListResult> {
  const res = await fetch(`/api/drawings?event=${encodeURIComponent(event)}`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new HttpError(res.status);
  // respuesta servida por el Service Worker desde caché = sin conexión
  if (res.headers.get("X-DL-Offline")) throw new Error("offline");
  const data = await res.json();
  return { items: data.items, settings: { ...DEFAULT_SETTINGS, ...data.settings } };
}

export async function saveSettings(event: string, s: Partial<Pick<PlayerSettings, "speed" | "names">>): Promise<PlayerSettings> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, ...s }),
  });
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()).settings;
}

/** Trazos de un dibujo (inmutables): caché en memoria + HTTP/Service Worker. */
export function getDrawing(id: string): Promise<Drawing> {
  const hit = cache.get(id);
  if (hit) return Promise.resolve(hit);
  let p = pending.get(id);
  if (!p) {
    p = fetch(`/api/drawings/${id}`)
      .then((r) => {
        if (!r.ok) throw new HttpError(r.status);
        return r.json() as Promise<Drawing>;
      })
      .then((d) => {
        cache.set(id, d);
        return d;
      })
      .finally(() => pending.delete(id));
    pending.set(id, p);
  }
  return p;
}

export const peekDrawing = (id: string) => cache.get(id);

export async function setStatus(event: string, id: string, status: Status) {
  const res = await fetch(`/api/drawings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, status }),
  });
  if (!res.ok) throw new HttpError(res.status);
}

export async function removeDrawing(event: string, id: string) {
  const res = await fetch(`/api/drawings/${id}?event=${encodeURIComponent(event)}`, { method: "DELETE" });
  if (!res.ok) throw new HttpError(res.status);
  cache.delete(id);
}

export function readEvent(): string {
  const e = new URLSearchParams(window.location.search).get("e");
  return e && /^[a-z0-9-]{1,32}$/.test(e) ? e : "main";
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `hace ${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(ts).toLocaleDateString("es");
}
