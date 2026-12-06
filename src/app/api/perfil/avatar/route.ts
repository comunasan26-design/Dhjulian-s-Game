import { NextResponse } from "next/server";
import { parseAvatar } from "@/lib/avatar";
import { HttpError, handle, readJson, requireUser } from "@/lib/http";
import { saveAvatar } from "@/lib/profile";

export const PUT = handle(async (req: Request) => {
  const user = await requireUser();
  const avatar = parseAvatar((await readJson(req)).avatar);
  if (!avatar) throw new HttpError(400, "Personagem inválido.");
  await saveAvatar(user.id, avatar);
  return NextResponse.json({ ok: true });
});
