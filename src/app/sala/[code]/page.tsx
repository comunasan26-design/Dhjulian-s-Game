import { redirect } from "next/navigation";
import { RoomClient } from "@/components/room/RoomClient";
import { SALA_DEBUG } from "@/components/sala3d/codigo";
import { Sala3D } from "@/components/sala3d/Sala3D";
import { getCurrentUser } from "@/lib/auth";
import { AVATAR_DEFAULT, decodeAvatar } from "@/lib/avatar";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  const { code } = await params;
  if (!user) redirect("/");
  // sala de depuração 3D: só você e bots, sem servidor de jogo
  if (code === SALA_DEBUG) {
    const row = await db().user.findUnique({ where: { id: user.id }, select: { avatar: true } });
    return <Sala3D name={user.username} avatar={row?.avatar ? decodeAvatar(row.avatar) : AVATAR_DEFAULT} />;
  }
  return <RoomClient code={code.toUpperCase()} meId={user.id} />;
}
