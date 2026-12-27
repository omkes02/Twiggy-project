import { redirect } from "next/navigation";
import { getSessionUserFromCookies, toPublicProfile } from "@/lib/auth/session";
import { Navbar } from "@/components/Navbar";
import { ProfileClient } from "@/components/ProfileClient";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await getSessionUserFromCookies();
  if (!user) redirect("/login");
  const publicUser = toPublicProfile(user);
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";

  return (
    <div className="min-h-screen">
      <Navbar user={publicUser} />
      <ProfileClient initialUser={publicUser} appUrl={appUrl} />
    </div>
  );
}
