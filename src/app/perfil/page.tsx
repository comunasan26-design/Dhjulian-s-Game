import { redirect } from "next/navigation";
import { ProfilePage } from "@/components/profile/ProfilePage";
import { getCurrentUser } from "@/lib/auth";
import { loadProfile } from "@/lib/profile";

export const dynamic = "force-dynamic";
export const metadata = { title: "Perfil — Dhjulian's Game" };

export default async function PerfilPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const data = await loadProfile(user.id);
  return <ProfilePage data={data} />;
}
