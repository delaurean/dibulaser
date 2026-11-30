import type { NextRequest } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { errorResponse, getStore } from "@/lib/store";
import { cleanSettings, parseEvent } from "@/lib/validate";

// Ajustes del player (velocidad, nombres). Leerlos es público; cambiarlos, solo con sesión de admin.
export async function GET(req: NextRequest) {
  const event = parseEvent(req.nextUrl.searchParams.get("event"));
  try {
    const settings = await getStore().getSettings(event);
    return Response.json({ event, settings }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PUT(req: NextRequest) {
  if (!isAdmin(req)) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const event = parseEvent(body.event);
  try {
    const store = getStore();
    const current = await store.getSettings(event);
    const settings = cleanSettings({ ...body, updatedAt: Date.now() }, current);
    await store.setSettings(event, settings);
    return Response.json({ event, settings });
  } catch (e) {
    return errorResponse(e);
  }
}
