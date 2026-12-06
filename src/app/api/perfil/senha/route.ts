import { NextResponse } from "next/server";
import { handle, readJson, requireUser } from "@/lib/http";
import { changePassword } from "@/lib/profile";

export const POST = handle(async (req: Request) => {
  const user = await requireUser();
  const body = await readJson(req);
  await changePassword(user.id, body.current, body.next);
  return NextResponse.json({ ok: true });
});
