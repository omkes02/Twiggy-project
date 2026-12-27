import { redirect } from "next/navigation";
import { getSessionUserFromCookies, toPublicProfile } from "@/lib/auth/session";
import { Navbar } from "@/components/Navbar";
import { OrdersClient } from "@/components/OrdersClient";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const user = await getSessionUserFromCookies();
  if (!user) redirect("/login");
  return (
    <div className="min-h-screen">
      <Navbar user={toPublicProfile(user)} />
      <OrdersClient />
    </div>
  );
}
