"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { CANONICAL_ALLERGENS, CITIES, DIETS, type Diet } from "@/lib/constants";
import type { PublicUserProfile } from "@/lib/auth/session";

interface TokenSummary {
  id: string;
  label: string;
  scope: string;
  expires_at: string;
  created_at: string;
}

export function ProfileClient({
  initialUser,
  appUrl,
}: {
  initialUser: PublicUserProfile;
  appUrl: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialUser.name);
  const [city, setCity] = useState(initialUser.city);
  const [addressLabel, setAddressLabel] = useState(initialUser.address_label);
  const [diet, setDiet] = useState<Diet>(initialUser.diet);
  const [allergens, setAllergens] = useState<string[]>(initialUser.allergens);
  const [budget, setBudget] = useState(initialUser.default_budget);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [tokens, setTokens] = useState<TokenSummary[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch("/api/profile/token")
      .then((r) => r.json())
      .then((d) => setTokens(d.tokens ?? []))
      .catch(() => {});
  }, []);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        city,
        address_label: addressLabel,
        diet,
        allergens,
        default_budget: Number(budget) || 500,
      }),
    });
    setSaving(false);
    if (res.ok) {
      setSavedMsg("Profile saved. Diet and allergen rules apply immediately on /mcp and Genie.");
      router.refresh();
    } else {
      setSavedMsg("Failed to save profile.");
    }
  }

  async function mintMcpToken() {
    const res = await fetch("/api/profile/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: `MCP Token (${new Date().toLocaleDateString()})` }),
    });
    const data = await res.json();
    if (res.ok) {
      setNewToken(data.token);
      setTokens((prev) => [
        {
          id: data.id,
          label: data.label,
          scope: "mcp",
          expires_at: data.expires_at,
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
    }
  }

  async function revokeToken(id: string) {
    await fetch(`/api/profile/token?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setTokens((prev) => prev.filter((t) => t.id !== id));
  }

  function copyText(text: string) {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const mcpUrl = `${appUrl.replace(/\/$/, "")}/mcp`;
  const configSnippet = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: { Authorization: `Bearer ${newToken ?? "<YOUR_MCP_TOKEN>"}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-8 md:grid-cols-2">
      <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
        <h1 className="text-lg font-bold text-zinc-900">Safety Profile & Address</h1>
        <p className="mt-1 text-xs text-zinc-500">
          Every MCP tool and Genie request enforces these rules server-side.
        </p>

        <form onSubmit={saveProfile} className="mt-4 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-700">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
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
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">
              Delivery address
            </label>
            <input
              value={addressLabel}
              onChange={(e) => setAddressLabel(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">Diet</label>
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value as Diet)}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm capitalize"
            >
              {DIETS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-700">
              Blocked allergens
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
                        : "border-zinc-200 bg-zinc-50 text-zinc-600"
                    }`}
                  >
                    {a.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          {savedMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {savedMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-[#f4511e] py-2 text-sm font-semibold text-white hover:bg-[#d84315] disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save profile"}
          </button>
        </form>
      </section>

      <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-zinc-900">
              <KeyRound className="h-4 w-4 text-[#f4511e]" />
              Connect an MCP Client
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Use your personal bearer token in Cursor, Claude Desktop, or MCP Inspector.
              Tokens are stored SHA-256 hashed and shown only once.
            </p>
          </div>
          <button
            onClick={mintMcpToken}
            className="shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-700"
          >
            New token
          </button>
        </div>

        {newToken && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="text-xs font-semibold text-amber-900">
              Copy this token now — it won&apos;t be shown again
            </div>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded bg-white px-2 py-1 text-[11px] text-zinc-900">
                {newToken}
              </code>
              <button
                onClick={() => copyText(newToken)}
                className="rounded-lg border border-amber-300 bg-white p-1.5 text-amber-900 hover:bg-amber-100"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        )}

        <div>
          <div className="mb-1 text-xs font-medium text-zinc-700">MCP endpoint</div>
          <code className="block rounded-lg bg-zinc-100 px-3 py-2 text-xs text-zinc-800">
            {mcpUrl}
          </code>
        </div>

        <div>
          <div className="mb-1 text-xs font-medium text-zinc-700">Client config snippet</div>
          <pre className="overflow-x-auto rounded-lg bg-zinc-950 p-3 text-[11px] text-zinc-100">
            {configSnippet}
          </pre>
        </div>

        <div>
          <div className="mb-2 text-xs font-medium text-zinc-700">Active MCP tokens</div>
          {tokens.length === 0 ? (
            <p className="text-xs text-zinc-400">No active personal tokens yet.</p>
          ) : (
            <ul className="space-y-2">
              {tokens.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between rounded-lg border border-zinc-200 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium text-zinc-900">{t.label}</div>
                    <div className="text-[11px] text-zinc-500">
                      Expires {new Date(t.expires_at).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    onClick={() => revokeToken(t.id)}
                    className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    title="Revoke token"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </main>
  );
}
