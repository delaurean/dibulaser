import type { Metadata } from "next";
import { AdminPage } from "@/components/ClientPages";

export const metadata: Metadata = { title: "dibu_laser · receptor" };

export default function Page() {
  return <AdminPage />;
}
