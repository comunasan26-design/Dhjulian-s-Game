import { notFound } from "next/navigation";
import { BakeSheet } from "@/components/tavern/BakeSheet";

export const metadata = { title: "Assar peças — Dhjulian's Game" };

/**
 * Estúdio de fotografia das peças do lobby (só em desenvolvimento): cada peça é desenhada ao vivo
 * e o script `npm run assar` fotografa e grava o WebP em public/tavern/m.
 */
export default async function BakePage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { s } = await searchParams;
  return <BakeSheet section={s === "animacoes" ? "animacoes" : "pecas"} />;
}
