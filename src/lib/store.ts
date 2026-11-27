// Almacenamiento: Upstash Redis si hay variables de entorno (Vercel),
// si no, archivos JSON en .data/ (desarrollo local u ordenador del show).
import { Redis } from "@upstash/redis";
import { promises as fs } from "fs";
import path from "path";
import type { Drawing, DrawingMeta, Status } from "./types";

interface Store {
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

function redisStore(redis: Redis): Store {
  return {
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
  return {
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

let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  store = url && token ? redisStore(new Redis({ url, token })) : fileStore();
  return store;
}

export const usingRedis = () =>
  Boolean(
    (process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL) &&
      (process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN),
  );
