import { NextResponse } from "next/server";
import { MESA3D_ACOES, type Mesa3DAction } from "@/game/mesa3d";
import { HttpError, handle, readJson, requireUser } from "@/lib/http";
import { payloadFor, performMesa3D } from "@/lib/rooms";

/** Sala de depuração 3D: jogar uma carta na mesa, pegar uma de volta, comprar, pôr a mão na mesa ou fazer um emote. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ code: string }> }) => {
  const user = await requireUser();
  const { code } = await ctx.params;
  const body = await readJson(req);
  const action = body.action as Mesa3DAction | undefined;
  if (!action || typeof action !== "object" || !MESA3D_ACOES.includes(action.t)) throw new HttpError(400, "Ação inválida.");
  const room = await performMesa3D(code, user.id, action);
  return NextResponse.json(payloadFor(room, user.id));
});
