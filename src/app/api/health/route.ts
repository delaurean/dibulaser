import { connection } from "next/server";
import { detectStorage, getStore } from "@/lib/store";

// Diagnóstico de la base de datos: abre /api/health en el navegador.
// Solo muestra NOMBRES de variables, nunca sus valores.
export async function GET() {
  await connection(); // siempre en el momento de la petición, nunca en el build
  const cfg = detectStorage();
  const envVarsFound = Object.keys(process.env)
    .filter((k) => /KV|REDIS|UPSTASH/i.test(k))
    .sort();

  let connectionStatus: string;
  let ok = false;
  try {
    const items = await getStore().list("main");
    ok = true;
    connectionStatus = `ok · ${items.length} dibujos en el evento "main"`;
  } catch (e) {
    connectionStatus = `error: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`;
  }

  const hint = ok
    ? cfg.kind === "file"
      ? "Funciona en modo local (carpeta .data)."
      : "La base de datos está conectada y responde."
    : cfg.kind === "file" && process.env.VERCEL
      ? "Este deploy no ve ninguna base de datos: conecta Upstash Redis al proyecto en el entorno Production y haz Redeploy (las variables solo llegan a los deploys nuevos)."
      : "Hay variables de base de datos pero la conexión falla: revisa que la base de datos siga activa y que las variables sean las de esa base de datos.";

  return Response.json(
    {
      ok,
      storage: cfg.kind,
      usingVars: cfg.vars,
      onVercel: Boolean(process.env.VERCEL),
      vercelEnv: process.env.VERCEL_ENV ?? null,
      envVarsFound,
      connection: connectionStatus,
      hint,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
