import { redirect } from "next/navigation";
import { getSessionUserFromCookies, toPublicProfile } from "@/lib/auth/session";
import { Navbar } from "@/components/Navbar";
import { GenieChat } from "@/components/GenieChat";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUserFromCookies();
  if (!user) redirect("/login");
  return (
    <div className="min-h-screen">
      <Navbar user={toPublicProfile(user)} />
      <GenieChat user={toPublicProfile(user)} />
    </div>
  );
}
