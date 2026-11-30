import type { NextRequest } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { errorResponse, getStore } from "@/lib/store";
import { parseEvent } from "@/lib/validate";

// Los trazos de un dibujo no cambian nunca: se pueden cachear para siempre (offline).
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/drawings/[id]">) {
  const { id } = await ctx.params;
  try {
    const d = await getStore().get(id);
    if (!d) return Response.json({ error: "No existe" }, { status: 404 });
    return Response.json(d, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } });
  } catch (e) {
    return errorResponse(e);
  }
}

// Moderar (ocultar / mostrar / borrar) solo con sesión de admin
export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/drawings/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const status = body.status;
  if (status !== "visible" && status !== "hidden") {
    return Response.json({ error: "Estado inválido" }, { status: 400 });
  }
  try {
    const m = await getStore().setStatus(parseEvent(body.event), id, status);
    if (!m) return Response.json({ error: "No existe" }, { status: 404 });
    return Response.json({ item: m });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/drawings/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const { id } = await ctx.params;
  try {
    await getStore().remove(parseEvent(req.nextUrl.searchParams.get("event")), id);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
