"use client";
// Las tres pantallas dependen del navegador (canvas, localStorage, URL):
// se renderizan solo en el cliente.
import dynamic from "next/dynamic";

export const DrawPage = dynamic(() => import("./DrawApp"), { ssr: false });
export const AdminPage = dynamic(() => import("./AdminApp"), { ssr: false });
export const PlayerPage = dynamic(() => import("./PlayerApp"), { ssr: false });
export const LoginPage = dynamic(() => import("./LoginApp"), { ssr: false });
