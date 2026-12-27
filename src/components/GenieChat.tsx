"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Minus,
  Plus,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Wrench,
} from "lucide-react";
import type { PublicUserProfile } from "@/lib/auth/session";
import { OrderStatusBadge, type TrackedOrder } from "@/components/OrdersClient";

interface ToolTrace {
  id: string;
  name: string;
  args: unknown;
  ok?: boolean;
  summary?: string;
}

interface PreviewData {
  confirmation_id: string;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: Array<{ dish_id: string; name: string; quantity: number; line_total: number }>;
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  delivery_address: { label: string; city: string };
  requires_high_value_confirm?: boolean;
  high_value_warning?: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: ToolTrace[];
  preview?: PreviewData;
  order?: { order_id: string; total: number; eta_minutes: number; status: string };
}

interface CartView {
  id: string;
  restaurant: { id: string; name: string; cuisine: string; is_open: boolean };
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    spice_level: number;
    veg_type: string;
    is_available: boolean;
  }>;
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  requires_high_value_confirm: boolean;
}

const STARTER_PROMPTS = [
  "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
  "kuch spicy aur veg 300 ke andar batao",
  "something nice",
  "order from Dosa Junction 7, whatever they recommend",
];

function ToolTraceList({ tools }: { tools: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  if (!tools.length) return null;
  return (
    <div className="mb-2 rounded-lg border border-zinc-200 bg-zinc-50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left font-medium text-zinc-700 hover:bg-zinc-100"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Wrench className="h-3 w-3 text-[#f4511e]" />
        <span>
          {tools.length} MCP tool call{tools.length > 1 ? "s" : ""}
        </span>
        <span className="ml-auto truncate text-[11px] font-normal text-zinc-500">
          {tools.map((t) => t.name).join(" → ")}
        </span>
      </button>
      {open && (
        <div className="space-y-1.5 border-t border-zinc-200 p-2.5">
          {tools.map((t) => (
            <div key={t.id} className="rounded bg-white p-2 ring-1 ring-zinc-200/70">
              <div className="flex items-center justify-between gap-2">
                <code className="font-semibold text-zinc-900">{t.name}</code>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    t.ok === undefined
                      ? "bg-zinc-100 text-zinc-500"
                      : t.ok
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-red-50 text-red-700"
                  }`}
                >
                  {t.ok === undefined ? "running…" : t.ok ? "ok" : "blocked"}
                </span>
              </div>
              {t.summary && <div className="mt-1 text-[11px] text-zinc-600">{t.summary}</div>}
              <pre className="mt-1 overflow-x-auto rounded bg-zinc-50 p-1.5 text-[10px] text-zinc-500">
                {JSON.stringify(t.args)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GenieChat({ user }: { user: PublicUserProfile }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartWarnings, setCartWarnings] = useState<string[]>([]);
  const [activeOrder, setActiveOrder] = useState<TrackedOrder | null>(null);
  const [highValueAck, setHighValueAck] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  async function refreshCart() {
    const res = await fetch("/api/cart");
    if (!res.ok) return;
    const data = await res.json();
    setCart(data.cart ?? null);
    setCartWarnings(data.warnings ?? []);
  }

  useEffect(() => {
    refreshCart();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  // G3: live SSE tracking pushed right into the chat panel after an order is placed
  useEffect(() => {
    if (!activeOrder || activeOrder.status === "DELIVERED" || activeOrder.status === "CANCELLED") {
      return;
    }
    const es = new EventSource(`/api/orders/${encodeURIComponent(activeOrder.order_id)}/stream`);
    es.onmessage = (event) => {
      try {
        const updated: TrackedOrder = JSON.parse(event.data);
        setActiveOrder(updated);
        if (updated.status === "DELIVERED" || updated.status === "CANCELLED") {
          es.close();
        }
      } catch {
        // ignore
      }
    };
    return () => es.close();
  }, [activeOrder?.order_id]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: "user", content: trimmed };
    const assistantId = `a_${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      tools: [],
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantMsg]);
    setInput("");
    setStreaming(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({
            role: m.role,
            content:
              m.preview
                ? `${m.content}\n[Preview ready: confirmation_id=${m.preview.confirmation_id}, total=₹${m.preview.total}]`
                : m.content,
          })),
        }),
      });

      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({ message: "Chat request failed." }));
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, content: `⚠️ ${err.message ?? "Error"}` } : m,
          ),
        );
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);

          if (ev.type === "text") {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + ev.delta } : m)),
            );
          } else if (ev.type === "tool_call") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, tools: [...(m.tools ?? []), { id: ev.id, name: ev.name, args: ev.args }] }
                  : m,
              ),
            );
          } else if (ev.type === "tool_result") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      tools: (m.tools ?? []).map((t) =>
                        t.id === ev.id ? { ...t, ok: ev.ok, summary: ev.summary } : t,
                      ),
                    }
                  : m,
              ),
            );
          } else if (ev.type === "cart_updated") {
            refreshCart();
          } else if (ev.type === "preview") {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, preview: ev.data } : m)),
            );
          } else if (ev.type === "order_placed") {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, order: ev.data } : m)),
            );
            refreshCart();
            fetch(`/api/orders/${encodeURIComponent(ev.data.order_id)}`)
              .then((r) => r.json())
              .then((d) => setActiveOrder(d))
              .catch(() => {});
          } else if (ev.type === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `${m.content}\n⚠️ ${ev.message}` } : m,
              ),
            );
          }
        }
      }
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, content: "⚠️ Connection lost. Please try again." } : m,
        ),
      );
    } finally {
      setStreaming(false);
    }
  }

  async function updateCartItem(dishId: string, quantity: number, mode: "set" | "remove") {
    const res = await fetch("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dishId, quantity: Math.max(1, quantity), mode }),
    });
    if (res.ok) {
      const data = await res.json();
      setCart(data.cart ?? null);
      setCartWarnings(data.warnings ?? []);
    }
  }

  async function directConfirmPreview(preview: PreviewData) {
    if (preview.requires_high_value_confirm && highValueAck !== preview.confirmation_id) {
      setHighValueAck(preview.confirmation_id);
      return;
    }
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        confirmation_id: preview.confirmation_id,
        confirm_high_value: preview.requires_high_value_confirm ? true : undefined,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setHighValueAck(null);
      await refreshCart();
      const tracked = await fetch(`/api/orders/${encodeURIComponent(data.order_id)}`).then((r) =>
        r.json(),
      );
      setActiveOrder(tracked);
      setMessages((prev) => [
        ...prev,
        {
          id: `sys_${Date.now()}`,
          role: "assistant",
          content: `Order **${data.order_id}** confirmed for ₹${data.total} (${data.eta_minutes} min ETA) to ${data.delivery_address.label}.`,
          order: data,
        },
      ]);
    } else {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          content: `⚠️ Could not place order (${data.error_code}): ${data.message}`,
        },
      ]);
    }
  }

  return (
    <div className="mx-auto grid h-[calc(100vh-3.5rem)] max-w-7xl grid-cols-1 gap-4 p-4 lg:grid-cols-[1fr_360px]">
      {/* Chat panel */}
      <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-100 text-[#d84315]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h1 className="text-sm font-bold text-zinc-900">Genie AI Assistant</h1>
              <p className="text-[11px] text-zinc-500">
                Calls the live <code>/mcp</code> server · Safety enforced in code
              </p>
            </div>
          </div>
          <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 sm:flex">
            <ShieldCheck className="h-3.5 w-3.5" />
            {user.diet}
            {user.allergens.length > 0 ? ` · no ${user.allergens.join("/")}` : ""}
          </span>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="mx-auto max-w-lg py-10 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-[#f4511e]">
                <Bot className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-bold text-zinc-900">
                What are you craving in {user.city}?
              </h2>
              <p className="mt-1 text-xs text-zinc-500">
                Ask in English or Hinglish. Genie filters strictly by your profile, previews the
                bill with fees &amp; GST, and waits for your explicit yes.
              </p>
              <div className="mt-5 grid gap-2 text-left">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 transition hover:border-orange-300 hover:bg-orange-50"
                  >
                    &ldquo;{prompt}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                  m.role === "user"
                    ? "bg-[#f4511e] text-white"
                    : "border border-zinc-200 bg-white text-zinc-900"
                }`}
              >
                {m.role === "assistant" && m.tools && <ToolTraceList tools={m.tools} />}
                <div className="whitespace-pre-wrap leading-relaxed">
                  {m.content || (m.role === "assistant" && streaming ? "Thinking…" : "")}
                </div>

                {m.preview && (
                  <div className="mt-3 rounded-xl border border-orange-200 bg-orange-50/70 p-3 text-xs text-zinc-800">
                    <div className="flex items-center justify-between font-bold text-zinc-900">
                      <span>Order Preview · {m.preview.restaurant.name}</span>
                      <span>₹{m.preview.total}</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-zinc-700">
                      {m.preview.items.map((item) => (
                        <div key={item.dish_id} className="flex justify-between">
                          <span>
                            {item.quantity}× {item.name}
                          </span>
                          <span>₹{item.line_total}</span>
                        </div>
                      ))}
                      <div className="border-t border-orange-200 pt-1 text-[11px] text-zinc-600">
                        Delivery ₹{m.preview.delivery_fee} · Packaging ₹{m.preview.packaging_fee} ·
                        GST ₹{m.preview.tax}
                      </div>
                      <div className="text-[11px] text-zinc-600">
                        ETA {m.preview.eta_minutes} min · {m.preview.delivery_address.label}
                      </div>
                    </div>
                    {m.preview.requires_high_value_confirm && (
                      <div className="mt-2 flex items-start gap-1.5 rounded bg-amber-100 px-2 py-1.5 text-[11px] text-amber-900">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          Above ₹2,000 guardrail: click twice (or confirm explicitly in chat) to
                          place this high-value order.
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => directConfirmPreview(m.preview!)}
                      className="mt-2.5 w-full rounded-lg bg-[#f4511e] py-2 font-semibold text-white hover:bg-[#d84315]"
                    >
                      {m.preview.requires_high_value_confirm &&
                      highValueAck !== m.preview.confirmation_id
                        ? `Confirm high-value total ₹${m.preview.total} (Step 1 of 2)`
                        : `Yes, place order · ₹${m.preview.total}`}
                    </button>
                  </div>
                )}

                {m.order && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Placed {m.order.order_id}
                  </div>
                )}
              </div>
            </div>
          ))}

          {activeOrder && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-zinc-900">
                  Live order tracking · {activeOrder.order_id}
                </div>
                <OrderStatusBadge status={activeOrder.status} />
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-600">
                <span>
                  {activeOrder.restaurant?.name} · ₹{activeOrder.total} · {activeOrder.eta_minutes}m
                  ETA
                </span>
                <Link href="/orders" className="font-semibold text-[#d84315] hover:underline">
                  View all orders
                </Link>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="flex gap-2 border-t border-zinc-100 p-3"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={streaming}
            placeholder="Ask Genie in English or Hinglish… (type 'yes' to confirm preview)"
            className="flex-1 rounded-xl border border-zinc-300 px-3.5 py-2.5 text-sm focus:border-[#f4511e] focus:outline-none disabled:bg-zinc-50"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="flex items-center gap-1.5 rounded-xl bg-[#f4511e] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#d84315] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </section>

      {/* Live Cart sidebar */}
      <aside className="flex min-h-0 flex-col rounded-2xl border border-zinc-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-900">
            <ShoppingBag className="h-4 w-4 text-[#f4511e]" />
            Live Cart
          </h2>
          {cart && (
            <span className="flex items-center gap-1 text-xs text-zinc-500">
              <Clock className="h-3 w-3" /> {cart.eta_minutes}m
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {cartWarnings.length > 0 && (
            <div className="mb-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
              {cartWarnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {!cart ? (
            <div className="py-12 text-center text-xs text-zinc-400">
              Your cart is empty.
              <br />
              Items Genie adds appear here live.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-lg bg-zinc-50 px-3 py-2">
                <div className="text-xs font-bold text-zinc-900">{cart.restaurant.name}</div>
                <div className="text-[11px] text-zinc-500">{cart.restaurant.cuisine}</div>
              </div>

              <ul className="space-y-2.5">
                {cart.items.map((item) => (
                  <li
                    key={item.dish_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-zinc-900">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        ₹{item.unit_price} each · spice {item.spice_level}/5
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          item.quantity > 1
                            ? updateCartItem(item.dish_id, item.quantity - 1, "set")
                            : updateCartItem(item.dish_id, 1, "remove")
                        }
                        className="rounded border border-zinc-200 p-1 hover:bg-zinc-100"
                      >
                        {item.quantity > 1 ? (
                          <Minus className="h-3 w-3" />
                        ) : (
                          <Trash2 className="h-3 w-3 text-red-500" />
                        )}
                      </button>
                      <span className="w-5 text-center text-xs font-semibold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartItem(item.dish_id, item.quantity + 1, "set")}
                        className="rounded border border-zinc-200 p-1 hover:bg-zinc-100"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {cart && (
          <div className="space-y-1.5 border-t border-zinc-100 p-4 text-xs">
            <div className="flex justify-between text-zinc-600">
              <span>Subtotal</span>
              <span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-zinc-600">
              <span>Delivery fee</span>
              <span>₹{cart.delivery_fee}</span>
            </div>
            <div className="flex justify-between text-zinc-600">
              <span>Packaging fee</span>
              <span>₹{cart.packaging_fee}</span>
            </div>
            <div className="flex justify-between text-zinc-600">
              <span>GST (5%)</span>
              <span>₹{cart.tax}</span>
            </div>
            <div className="flex justify-between border-t border-zinc-200 pt-2 text-sm font-bold text-zinc-900">
              <span>Total payable</span>
              <span>₹{cart.total}</span>
            </div>
            <button
              type="button"
              onClick={() => sendMessage("preview my order")}
              disabled={streaming}
              className="mt-2 w-full rounded-xl bg-zinc-900 py-2.5 text-xs font-semibold text-white hover:bg-zinc-700 disabled:opacity-50"
            >
              Ask Genie to preview order
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
