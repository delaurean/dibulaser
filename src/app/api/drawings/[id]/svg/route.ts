import type { NextRequest } from "next/server";
import { errorResponse, getStore } from "@/lib/store";
import { toSVG } from "@/lib/draw";
import type { Drawing } from "@/lib/types";

// SVG vectorial del dibujo (para láser / MadMapper). ?bg=000000 añade fondo.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/drawings/[id]/svg">) {
  const { id } = await ctx.params;
  let d: Drawing | null;
  try {
    d = await getStore().get(id);
  } catch (e) {
    return errorResponse(e);
  }
  if (!d) return new Response("No existe", { status: 404 });
  const bg = req.nextUrl.searchParams.get("bg");
  const svg = toSVG(d, { background: bg && /^[0-9a-f]{6}$/i.test(bg) ? `#${bg}` : null });
  const safe = d.name.replace(/[^\w-]+/g, "_").slice(0, 30) || "dibujo";
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml",
      "Content-Disposition": `inline; filename="${safe}-${d.id}.svg"`,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
