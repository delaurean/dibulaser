import type { NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth";
import { errorResponse, getStore } from "@/lib/store";
import { cleanName, cleanStrokes, parseEvent } from "@/lib/validate";
import type { Drawing, DrawingMeta } from "@/lib/types";

// Lista de metadatos (ligera). Los trazos se piden por id y se cachean.
// El público (player) solo ve los visibles; el admin con sesión ve también los ocultos.
export async function GET(req: NextRequest) {
  const event = parseEvent(req.nextUrl.searchParams.get("event"));
  try {
    const store = getStore();
    const [all, settings] = await Promise.all([store.list(event), store.getSettings(event)]);
    const items = isAdmin(req) ? all : all.filter((i) => i.status === "visible");
    return Response.json({ event, items, settings }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }
  const event = parseEvent(body.event);
  const name = cleanName(body.name);
  if (!name) return Response.json({ error: "Falta el nombre" }, { status: 400 });
  const strokes = cleanStrokes(body.strokes);
  if (!strokes) return Response.json({ error: "Dibujo vacío o demasiado grande" }, { status: 400 });

  try {
    const store = getStore();
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (!(await store.rateLimit(`post:${ip}`, 6, 60))) {
      return Response.json({ error: "Demasiados envíos, espera un minuto" }, { status: 429 });
    }

    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const createdAt = Date.now();
    const drawing: Drawing = { id, event, name, createdAt, strokes };
    const meta: DrawingMeta = {
      id,
      event,
      name,
      createdAt,
      status: "visible", // post-moderación: sale directo, se puede ocultar después
      strokeCount: strokes.length,
      pointCount: strokes.reduce((n, s) => n + s.points.length, 0),
    };
    await store.add(drawing, meta);
    return Response.json({ item: meta }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
