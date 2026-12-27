"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Utensils } from "lucide-react";
import { CANONICAL_ALLERGENS, CITIES, DIETS, type Diet } from "@/lib/constants";

export function AuthForm() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [addressLabel, setAddressLabel] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(300);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function submitAuth(payload: Record<string, unknown>, endpoint: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Authentication failed.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "login") {
      submitAuth({ email, password }, "/api/auth/login");
    } else {
      submitAuth(
        {
          email,
          password,
          name,
          city,
          address_label: addressLabel || undefined,
          diet,
          allergens,
          default_budget: Number(budget) || 500,
        },
        "/api/auth/signup",
      );
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f4511e] text-white">
            <Utensils className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-bold text-zinc-900">Twiggy Genie</h1>
            <p className="text-xs text-zinc-500">
              AI food ordering with server-enforced safety guardrails
            </p>
          </div>
        </div>

        <div className="mb-4 flex rounded-lg bg-zinc-100 p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`flex-1 rounded-md py-1.5 transition ${
              mode === "login" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-600"
            }`}
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
            className={`flex-1 rounded-md py-1.5 transition ${
              mode === "signup" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-600"
            }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "signup" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-700">Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-[#f4511e] focus:outline-none"
                placeholder="Your name"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-[#f4511e] focus:outline-none"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">Password</label>
            <input
              required
              type="password"
              minLength={mode === "signup" ? 6 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-[#f4511e] focus:outline-none"
              placeholder="••••••••"
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-[#f4511e] focus:outline-none"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">Diet</label>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as Diet)}
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm capitalize focus:border-[#f4511e] focus:outline-none"
                  >
                    {DIETS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Address label
                  </label>
                  <input
                    value={addressLabel}
                    onChange={(e) => setAddressLabel(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-[#f4511e] focus:outline-none"
                    placeholder="Indiranagar, Bengaluru"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700">
                    Default budget (₹)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-[#f4511e] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700">
                  Allergens to strictly block
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {CANONICAL_ALLERGENS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? "border-red-300 bg-red-50 text-red-700"
                            : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100"
                        }`}
                      >
                        {a.replace("_", " ")}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[#f4511e] py-2.5 text-sm font-semibold text-white transition hover:bg-[#d84315] disabled:opacity-60"
          >
            {loading ? "Please wait..." : mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>

        <div className="mt-5 rounded-xl border border-orange-100 bg-orange-50/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs text-zinc-700">
              <div className="flex items-center gap-1 font-semibold text-zinc-900">
                <ShieldCheck className="h-3.5 w-3.5 text-[#d84315]" />
                Demo account (veg, no peanuts, Bengaluru)
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-600">
                demo@twiggy.app / twiggy-demo-2026
              </div>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() =>
                submitAuth(
                  { email: "demo@twiggy.app", password: "twiggy-demo-2026" },
                  "/api/auth/login",
                )
              }
              className="shrink-0 rounded-lg border border-orange-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#d84315] hover:bg-orange-100"
            >
              Try demo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
