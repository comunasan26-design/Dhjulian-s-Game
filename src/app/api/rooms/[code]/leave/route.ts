import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { HttpError, handle, requireUser } from "@/lib/http";
import { SALA_DEBUG } from "@/components/sala3d/codigo";
import { bumpVersion, leaveMesa3D, loadRoom } from "@/lib/rooms";

/** Sai da sala (só antes da partida começar; na sala de depuração 3D, a qualquer hora). */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ code: string }> }) => {
  const user = await requireUser();
  const { code } = await ctx.params;
  const room = await loadRoom(code);
  if (!room.players.some((p) => p.userId === user.id)) return NextResponse.json({ ok: true });
  const debug = room.code === SALA_DEBUG;
  if (room.status === "PLAYING" && !debug) throw new HttpError(400, "A partida está em andamento: você pode sair da tela e voltar depois.");
  if (debug) await leaveMesa3D(room, user.id);
  await db().roomPlayer.delete({ where: { roomId_userId: { roomId: room.id, userId: user.id } } });
  const rest = room.players.filter((p) => p.userId !== user.id);
  if (rest.length === 0) {
    await db().room.delete({ where: { id: room.id } });
    return NextResponse.json({ ok: true });
  }
  if (room.hostId === user.id) {
    await db().room.update({ where: { id: room.id }, data: { hostId: rest[0].userId } });
  }
  await bumpVersion(room.id);
  return NextResponse.json({ ok: true });
});
