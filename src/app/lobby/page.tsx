import { redirect } from "next/navigation";
import { TavernLobby } from "@/components/tavern/TavernLobby";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LobbyPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  return <TavernLobby username={user.username} />;
}
