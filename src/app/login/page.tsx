import { redirect } from "next/navigation";
import { getSessionUserFromCookies } from "@/lib/auth/session";
import { AuthForm } from "@/components/AuthForm";
import { Navbar } from "@/components/Navbar";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getSessionUserFromCookies();
  if (user) redirect("/");
  return (
    <div className="min-h-screen">
      <Navbar user={null} />
      <AuthForm />
    </div>
  );
}
