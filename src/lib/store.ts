// Almacenamiento: Upstash Redis (API REST) o Redis normal si hay variables de entorno (Vercel),
// si no, archivos JSON en .data/ (desarrollo local u ordenador del show).
import { Redis } from "@upstash/redis";
import { createClient } from "redis";
import { promises as fs } from "fs";
import path from "path";
import type { Drawing, DrawingMeta, PlayerSettings, Status } from "./types";
import { cleanSettings } from "./validate";

interface Store {
  getSettings(event: string): Promise<PlayerSettings>;
  setSettings(event: string, s: PlayerSettings): Promise<void>;
  add(d: Drawing, m: DrawingMeta): Promise<void>;
  list(event: string): Promise<DrawingMeta[]>;
  get(id: string): Promise<Drawing | null>;
  setStatus(event: string, id: string, status: Status): Promise<DrawingMeta | null>;
  remove(event: string, id: string): Promise<void>;
  /** true si se permite la acción (máx `max` por ventana de `windowSec`) */
  rateLimit(key: string, max: number, windowSec: number): Promise<boolean>;
}

const metaKey = (event: string) => `dl:${event}:meta`;
const dataKey = (id: string) => `dl:d:${id}`;
const settingsKey = (event: string) => `dl:${event}:settings`;

function redisStore(redis: Redis): Store {
  return {
    async getSettings(event) {
      return cleanSettings(await redis.get(settingsKey(event)));
    },
    async setSettings(event, s) {
      await redis.set(settingsKey(event), s);
    },
    async add(d, m) {
      await redis.set(dataKey(d.id), d);
      await redis.hset(metaKey(m.event), { [m.id]: m });
    },
    async list(event) {
      const all = await redis.hgetall<Record<string, DrawingMeta>>(metaKey(event));
      return Object.values(all ?? {}).sort((a, b) => a.createdAt - b.createdAt);
    },
    async get(id) {
      return (await redis.get<Drawing>(dataKey(id))) ?? null;
    },
    async setStatus(event, id, status) {
      const m = await redis.hget<DrawingMeta>(metaKey(event), id);
      if (!m) return null;
      const next = { ...m, status };
      await redis.hset(metaKey(event), { [id]: next });
      return next;
    },
    async remove(event, id) {
      await redis.hdel(metaKey(event), id);
      await redis.del(dataKey(id));
    },
    async rateLimit(key, max, windowSec) {
      const k = `dl:rl:${key}`;
      const n = await redis.incr(k);
      if (n === 1) await redis.expire(k, windowSec);
      return n <= max;
    },
  };
}

function fileStore(): Store {
  const dir = path.join(process.cwd(), ".data");
  const metaFile = (event: string) => path.join(dir, `meta-${event}.json`);
  const dataFile = (id: string) => path.join(dir, "d", `${id}.json`);
  const hits = new Map<string, { n: number; until: number }>();
  let queue: Promise<unknown> = Promise.resolve();
  // serializa escrituras para no pisar el archivo de metadatos
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => {});
    return p;
  };
  const readMeta = async (event: string): Promise<Record<string, DrawingMeta>> => {
    try {
      return JSON.parse(await fs.readFile(metaFile(event), "utf8"));
    } catch {
      return {};
    }
  };
  const writeMeta = async (event: string, m: Record<string, DrawingMeta>) => {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(metaFile(event), JSON.stringify(m));
  };
  const settingsFile = (event: string) => path.join(dir, `settings-${event}.json`);
  return {
    async getSettings(event) {
      try {
        return cleanSettings(JSON.parse(await fs.readFile(settingsFile(event), "utf8")));
      } catch {
        return cleanSettings(null);
      }
    },
    setSettings: (event, s) =>
      serial(async () => {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(settingsFile(event), JSON.stringify(s));
      }),
    add: (d, m) =>
      serial(async () => {
        await fs.mkdir(path.dirname(dataFile(d.id)), { recursive: true });
        await fs.writeFile(dataFile(d.id), JSON.stringify(d));
        const all = await readMeta(m.event);
        all[m.id] = m;
        await writeMeta(m.event, all);
      }),
    async list(event) {
      return Object.values(await readMeta(event)).sort((a, b) => a.createdAt - b.createdAt);
    },
    async get(id) {
      try {
        return JSON.parse(await fs.readFile(dataFile(id), "utf8"));
      } catch {
        return null;
      }
    },
    setStatus: (event, id, status) =>
      serial(async () => {
        const all = await readMeta(event);
        if (!all[id]) return null;
        all[id] = { ...all[id], status };
        await writeMeta(event, all);
        return all[id];
      }),
    remove: (event, id) =>
      serial(async () => {
        const all = await readMeta(event);
        delete all[id];
        await writeMeta(event, all);
        await fs.rm(dataFile(id), { force: true });
      }),
    async rateLimit(key, max, windowSec) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || h.until < now) {
        hits.set(key, { n: 1, until: now + windowSec * 1000 });
        return true;
      }
      h.n++;
      return h.n <= max;
    },
  };
}

// Redis "normal" por TCP (p. ej. la integración "Redis" de Vercel, que solo da REDIS_URL).
// Guarda lo mismo que la versión Upstash (JSON en texto), así que los datos son compatibles.
const newRedisClient = (url: string) => createClient({ url, socket: { connectTimeout: 5000 } });
type RedisClient = ReturnType<typeof newRedisClient>;

function tcpRedisStore(url: string): Store {
  let conn: Promise<RedisClient> | null = null;
  const r = (): Promise<RedisClient> => {
    if (!conn) {
      const client = newRedisClient(url);
      client.on("error", (e) => console.error("[redis]", e?.message ?? e));
      conn = client.connect().then(
        () => client,
        (e) => {
          conn = null;
          throw e;
        },
      );
    }
    return conn;
  };
  return {
    async getSettings(event) {
      const v = await (await r()).get(settingsKey(event));
      return cleanSettings(typeof v === "string" ? JSON.parse(v) : null);
    },
    async setSettings(event, s) {
      await (await r()).set(settingsKey(event), JSON.stringify(s));
    },
    async add(d, m) {
      const c = await r();
      await c.set(dataKey(d.id), JSON.stringify(d));
      await c.hSet(metaKey(m.event), m.id, JSON.stringify(m));
    },
    async list(event) {
      const all = await (await r()).hGetAll(metaKey(event));
      return Object.values(all as Record<string, string>)
        .map((v) => JSON.parse(v) as DrawingMeta)
        .sort((a, b) => a.createdAt - b.createdAt);
    },
    async get(id) {
      const v = await (await r()).get(dataKey(id));
      return typeof v === "string" ? (JSON.parse(v) as Drawing) : null;
    },
    async setStatus(event, id, status) {
      const c = await r();
      const v = await c.hGet(metaKey(event), id);
      if (typeof v !== "string") return null;
      const next = { ...(JSON.parse(v) as DrawingMeta), status };
      await c.hSet(metaKey(event), id, JSON.stringify(next));
      return next;
    },
    async remove(event, id) {
      const c = await r();
      await c.hDel(metaKey(event), id);
      await c.del(dataKey(id));
    },
    async rateLimit(key, max, windowSec) {
      const c = await r();
      const k = `dl:rl:${key}`;
      const n = await c.incr(k);
      if (n === 1) await c.expire(k, windowSec);
      return n <= max;
    },
  };
}

// ---------- Elegir almacenamiento según las variables de entorno ----------

export type StorageConfig =
  | { kind: "upstash"; url: string; token: string; vars: string[] }
  | { kind: "redis"; url: string; vars: string[] }
  | { kind: "file"; vars: string[] };

/**
 * Busca las llaves de la base de datos. Acepta cualquier prefijo
 * (KV_REST_API_URL, STORAGE_KV_REST_API_URL, UPSTASH_REDIS_REST_URL…)
 * y, si no hay API REST de Upstash, una URL redis:// (REDIS_URL, KV_URL…).
 */
export function detectStorage(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const keys = Object.keys(env).sort();
  const pairs: [string, string][] = [
    ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
  ];
  for (const [urlSuffix, tokenSuffix] of pairs) {
    for (const k of keys) {
      if (!k.endsWith(urlSuffix) || !env[k]) continue;
      const tokenVar = k.slice(0, -urlSuffix.length) + tokenSuffix;
      if (env[tokenVar]) return { kind: "upstash", url: env[k]!, token: env[tokenVar]!, vars: [k, tokenVar] };
    }
  }
  for (const k of keys) {
    const v = env[k];
    if (/(^|_)(REDIS_URL|KV_URL)$/.test(k) && v && /^rediss?:\/\//.test(v)) return { kind: "redis", url: v, vars: [k] };
  }
  return { kind: "file", vars: [] };
}

/** Error con un mensaje pensado para mostrárselo a la persona. */
export class StorageError extends Error {}

let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;
  const cfg = detectStorage();
  if (cfg.kind === "upstash") store = redisStore(new Redis({ url: cfg.url, token: cfg.token }));
  else if (cfg.kind === "redis") store = tcpRedisStore(cfg.url);
  else if (process.env.VERCEL) {
    // en Vercel no se puede escribir en disco: sin base de datos no hay dónde guardar
    throw new StorageError(
      "La base de datos no está conectada a este deploy. Conecta Upstash Redis al proyecto (entorno Production) y haz Redeploy.",
    );
  } else store = fileStore();
  return store;
}

/** Respuesta JSON de error con un mensaje legible (y el detalle en los logs de Vercel). */
export function errorResponse(e: unknown): Response {
  console.error("[dibu_laser]", e);
  if (e instanceof StorageError) return Response.json({ error: e.message }, { status: 503 });
  const msg = e instanceof Error ? e.message : String(e);
  return Response.json({ error: `Error de la base de datos: ${msg.slice(0, 200)}` }, { status: 500 });
}
