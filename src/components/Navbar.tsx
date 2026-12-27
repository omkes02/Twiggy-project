"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Package, Sparkles, User, Utensils } from "lucide-react";
import type { PublicUserProfile } from "@/lib/auth/session";

const DIET_COLORS: Record<string, string> = {
  jain: "bg-emerald-100 text-emerald-800 border-emerald-200",
  veg: "bg-green-100 text-green-800 border-green-200",
  eggetarian: "bg-amber-100 text-amber-800 border-amber-200",
  nonveg: "bg-rose-100 text-rose-800 border-rose-200",
};

export function Navbar({ user }: { user: PublicUserProfile | null }) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-bold text-zinc-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f4511e] text-white">
              <Utensils className="h-4 w-4" />
            </span>
            <span className="tracking-tight">Twiggy</span>
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-semibold text-[#d84315]">
              Genie
            </span>
          </Link>

          {user && (
            <nav className="flex items-center gap-1 text-sm">
              <Link
                href="/"
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  pathname === "/"
                    ? "bg-orange-50 text-[#d84315]"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Chat
              </Link>
              <Link
                href="/orders"
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  pathname === "/orders"
                    ? "bg-orange-50 text-[#d84315]"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                <Package className="h-3.5 w-3.5" />
                Orders
              </Link>
              <Link
                href="/profile"
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  pathname === "/profile"
                    ? "bg-orange-50 text-[#d84315]"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                <User className="h-3.5 w-3.5" />
                Profile & MCP
              </Link>
            </nav>
          )}
        </div>

        {user ? (
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-zinc-500 sm:inline">{user.city}</span>
            <span
              className={`rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${
                DIET_COLORS[user.diet] ?? DIET_COLORS.veg
              }`}
            >
              {user.diet}
            </span>
            {user.allergens.length > 0 && (
              <span className="hidden rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 md:inline">
                No {user.allergens.join(", ")}
              </span>
            )}
            <button
              onClick={handleLogout}
              className="ml-1 flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900"
              title="Log out"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="rounded-lg bg-[#f4511e] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-[#d84315]"
          >
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}
