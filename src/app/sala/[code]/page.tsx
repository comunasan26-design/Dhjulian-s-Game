import { redirect } from "next/navigation";
import { RoomClient } from "@/components/room/RoomClient";
import { SALA_DEBUG } from "@/components/sala3d/codigo";
import { getCurrentUser } from "@/lib/auth";
import { ensureDebugRoom } from "@/lib/rooms";

export const dynamic = "force-dynamic";

export default async function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  const { code } = await params;
  if (!user) redirect("/");
  // sala de depuração 3D: existe sempre (quem chega pelo link também a cria)
  if (code === SALA_DEBUG) await ensureDebugRoom(user.id);
  return <RoomClient code={code.toUpperCase()} meId={user.id} />;
}
