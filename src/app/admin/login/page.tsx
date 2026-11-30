import type { Metadata } from "next";
import { LoginPage } from "@/components/ClientPages";

export const metadata: Metadata = { title: "dibu_laser · entrar" };

export default function Page() {
  return <LoginPage />;
}
