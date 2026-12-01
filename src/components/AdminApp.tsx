"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { HttpError, fetchList, getDrawing, readEvent, removeDrawing, setStatus, timeAgo } from "@/lib/client";
import { toSVG } from "@/lib/draw";
import type { Drawing, DrawingMeta, PlayerSettings, Status } from "@/lib/types";
import SettingsPanel from "./SettingsPanel";
import { Replay, Thumb } from "./Thumb";
import s from "./AdminApp.module.css";

type Filter = "all" | Status;

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// recarga completa a propósito: así la sesión se comprueba de nuevo en el servidor
// eslint-disable-next-line @next/next/no-location-assign-relative-destination
const goLogin = () => window.location.assign(`/admin/login${window.location.search}`);
const isUnauthorized = (e: unknown) => e instanceof HttpError && e.status === 401;

const fileName = (m: { name: string; id: string }) => `${m.name.replace(/[^\w-]+/g, "_").slice(0, 30) || "dibujo"}-${m.id}`;

export default function AdminApp() {
  const [event] = useState<string>(readEvent);
  const [items, setItems] = useState<DrawingMeta[]>([]);
  const [online, setOnline] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [preview, setPreview] = useState<Drawing | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [qr, setQr] = useState<{ url: string; img: string } | null>(null);
  const [hasPassword, setHasPassword] = useState(false);
  const [settings, setSettings] = useState<PlayerSettings | null>(null);

  useEffect(() => {
    fetch("/api/admin/session", { cache: "no-store" })
      .then((r) => r.json())
      .then((s) => setHasPassword(s.mode === "password"))
      .catch(() => {});
  }, []);

  const logout = async () => {
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => {});
    goLogin();
  };

  const refresh = useCallback(async () => {
    try {
      const res = await fetchList(event);
      setItems(res.items);
      setSettings((cur) => cur ?? res.settings); // el panel se inicia una vez; luego manda lo que toques
      setOnline(true);
    } catch (e) {
      if (isUnauthorized(e)) return goLogin();
      setOnline(false);
    }
    setNow(Date.now());
  }, [event]);

  useEffect(() => {
    // sondeo del servidor: los setState ocurren tras el fetch, no en el cuerpo del efecto
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const counts = useMemo(
    () => ({
      all: items.length,
      visible: items.filter((i) => i.status === "visible").length,
      hidden: items.filter((i) => i.status === "hidden").length,
    }),
    [items],
  );

  // para el Preview: los visibles, los más nuevos primero
  const previewItems = useMemo(
    () => items.filter((i) => i.status === "visible").sort((a, b) => b.createdAt - a.createdAt),
    [items],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items
      .filter((i) => filter === "all" || i.status === filter)
      .filter((i) => !needle || i.name.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [items, filter, q]);

  const toggle = async (m: DrawingMeta) => {
    if (!event) return;
    const next: Status = m.status === "visible" ? "hidden" : "visible";
    setItems((xs) => xs.map((x) => (x.id === m.id ? { ...x, status: next } : x)));
    try {
      await setStatus(event, m.id, next);
    } catch (e) {
      if (isUnauthorized(e)) return goLogin();
      refresh();
    }
  };

  const del = async (m: DrawingMeta) => {
    if (!event) return;
    if (confirmDel !== m.id) {
      setConfirmDel(m.id);
      setTimeout(() => setConfirmDel((c) => (c === m.id ? null : c)), 2500);
      return;
    }
    setConfirmDel(null);
    setItems((xs) => xs.filter((x) => x.id !== m.id));
    if (preview?.id === m.id) setPreview(null);
    try {
      await removeDrawing(event, m.id);
    } catch (e) {
      if (isUnauthorized(e)) return goLogin();
      refresh();
    }
  };

  const svg = async (m: DrawingMeta) => {
    const d = await getDrawing(m.id);
    download(`${fileName(m)}.svg`, toSVG(d), "image/svg+xml");
  };

  const exportAll = async () => {
    const visibles = items.filter((i) => i.status === "visible");
    const drawings = await Promise.all(visibles.map((m) => getDrawing(m.id)));
    download(`dibu_laser-${event}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ event, drawings }), "application/json");
  };

  const showQr = async () => {
    const url = `${window.location.origin}/${event && event !== "main" ? `?e=${event}` : ""}`;
    const img = await QRCode.toDataURL(url, { width: 720, margin: 2, color: { dark: "#000000", light: "#ffffff" } });
    setQr({ url, img });
  };

  const playerUrl = `/player${event && event !== "main" ? `?e=${event}` : ""}`;

  return (
    <main className={s.app}>
      <header className={s.top}>
        <div className={s.brand}>
          <span className={s.logo}>dibu_laser</span>
          <span className={s.sub}>receptor · {event ?? "…"}</span>
          <span className={`${s.status} ${online ? s.ok : s.off}`}>{online ? "en línea" : "sin conexión"}</span>
        </div>
        <div className={s.topActions}>
          <button onClick={showQr}>QR</button>
          <button onClick={exportAll} disabled={!counts.visible}>
            Exportar JSON
          </button>
          <a className={s.linkBtn} href={playerUrl} target="_blank" rel="noreferrer">
            Abrir player ↗
          </a>
          {hasPassword && <button onClick={logout}>Salir</button>}
        </div>
      </header>

      {settings && <SettingsPanel event={event} initial={settings} items={previewItems} onUnauthorized={goLogin} />}

      <div className={s.bar}>
        <div className={s.tabs}>
          {(
            [
              ["all", "Todos"],
              ["visible", "Visibles"],
              ["hidden", "Ocultos"],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button key={k} className={filter === k ? s.tabOn : ""} onClick={() => setFilter(k)}>
              {label} <span className={s.count}>{counts[k]}</span>
            </button>
          ))}
        </div>
        <input type="search" placeholder="Buscar por nombre…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {shown.length === 0 ? (
        <p className={s.empty}>{items.length ? "Nada con este filtro." : "Aún no hay dibujos. Comparte el QR para empezar."}</p>
      ) : (
        <div className={s.grid}>
          {shown.map((m) => (
            <article key={m.id} className={`${s.card} ${m.status === "hidden" ? s.hidden : ""}`}>
              <button className={s.thumbBtn} onClick={async () => setPreview(await getDrawing(m.id))} title="Ver animación">
                <Thumb id={m.id} size={220} />
                {m.status === "hidden" && <span className={s.badge}>Oculto</span>}
              </button>
              <div className={s.meta}>
                <strong title={m.name}>{m.name}</strong>
                <span>
                  {timeAgo(m.createdAt, now)} · {m.strokeCount} trazos
                </span>
              </div>
              <div className={s.cardActions}>
                <button onClick={() => toggle(m)} className={m.status === "visible" ? "" : s.show}>
                  {m.status === "visible" ? "Ocultar" : "Mostrar"}
                </button>
                <button onClick={() => svg(m)} title="Descargar SVG">
                  SVG
                </button>
                <button onClick={() => del(m)} className="danger" title="Eliminar definitivamente">
                  {confirmDel === m.id ? "¿Borrar?" : "✕"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {preview && (
        <div className={s.modal} onClick={() => setPreview(null)}>
          <div className={s.modalCard} onClick={(e) => e.stopPropagation()}>
            <Replay drawing={preview} size={520} />
            <div className={s.modalFoot}>
              <strong>{preview.name}</strong>
              <span>{new Date(preview.createdAt).toLocaleString("es")}</span>
              <button onClick={() => setPreview(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {qr && (
        <div className={s.modal} onClick={() => setQr(null)}>
          <div className={s.modalCard} onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.img} alt="QR para dibujar" className={s.qr} />
            <div className={s.modalFoot}>
              <code>{qr.url}</code>
              <a className={s.linkBtn} href={qr.img} download={`dibu_laser-qr-${event}.png`}>
                Descargar PNG
              </a>
              <button onClick={() => setQr(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
