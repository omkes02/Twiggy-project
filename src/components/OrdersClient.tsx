"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Radio, XCircle } from "lucide-react";
import { CANCELLABLE_STATUSES, ORDER_STATUSES, type OrderStatus } from "@/lib/constants";

export interface TrackedOrder {
  order_id: string;
  restaurant: { id: string; name: string; city?: string };
  items: Array<{ dish_id: string; name: string; quantity: number; line_total: number }>;
  status: OrderStatus;
  timeline: Array<{ status: OrderStatus; at: string; note: string }>;
  total: number;
  eta_minutes: number;
  delivery_address: { label: string; city: string };
  placed_at: string;
  cancelled_at: string | null;
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  if (status === "CANCELLED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
        <XCircle className="h-3 w-3" /> CANCELLED
      </span>
    );
  }
  if (status === "DELIVERED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="h-3 w-3" /> DELIVERED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-[#d84315]">
      <Radio className="h-3 w-3 animate-pulse" /> {status.replaceAll("_", " ")}
    </span>
  );
}

export function OrdersClient() {
  const [orders, setOrders] = useState<TrackedOrder[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/orders")
      .then((r) => r.json())
      .then((d) => setOrders(d.orders ?? []))
      .finally(() => setLoading(false));
  }, []);

  // Subscribe to SSE live updates (G3) for active orders
  useEffect(() => {
    const active = orders.filter(
      (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED",
    );
    const sources = active.map((o) => {
      const es = new EventSource(`/api/orders/${encodeURIComponent(o.order_id)}/stream`);
      es.onmessage = (event) => {
        try {
          const updated: TrackedOrder = JSON.parse(event.data);
          setOrders((prev) =>
            prev.map((row) => (row.order_id === updated.order_id ? updated : row)),
          );
          if (updated.status === "DELIVERED" || updated.status === "CANCELLED") {
            es.close();
          }
        } catch {
          // ignore malformed chunk
        }
      };
      return es;
    });
    return () => sources.forEach((es) => es.close());
  }, [orders.map((o) => `${o.order_id}:${o.status}`).join(",")]);

  async function handleCancel(orderId: string) {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Cancelled from Orders page" }),
    });
    if (res.ok) {
      const refreshed = await fetch(`/api/orders/${encodeURIComponent(orderId)}`).then((r) =>
        r.json(),
      );
      setOrders((prev) => prev.map((o) => (o.order_id === orderId ? refreshed : o)));
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex items-end justify-between">
        <div>
          <h1 className="text-xl font-bold text-zinc-900">Your Orders</h1>
          <p className="text-xs text-zinc-500">
            Live SSE tracking updates every stage: PLACED → ACCEPTED → PREPARING →
            OUT_FOR_DELIVERY → DELIVERED
          </p>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
          Loading orders...
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
          No orders yet. Ask Genie to find something delicious!
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const stageIndex = ORDER_STATUSES.indexOf(
              order.status as (typeof ORDER_STATUSES)[number],
            );
            return (
              <div
                key={order.order_id}
                className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-zinc-900">
                        {order.restaurant?.name ?? order.order_id}
                      </span>
                      <OrderStatusBadge status={order.status} />
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                      {order.order_id} · {order.delivery_address.label}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-bold text-zinc-900">₹{order.total}</div>
                    <div className="flex items-center justify-end gap-1 text-xs text-zinc-500">
                      <Clock className="h-3 w-3" /> {order.eta_minutes} min ETA
                    </div>
                  </div>
                </div>

                {order.status !== "CANCELLED" && (
                  <div className="mt-4 grid grid-cols-5 gap-1">
                    {ORDER_STATUSES.map((s, idx) => (
                      <div key={s} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full ${
                            idx <= stageIndex ? "bg-[#f4511e]" : "bg-zinc-200"
                          }`}
                        />
                        <div
                          className={`text-[10px] font-medium ${
                            idx <= stageIndex ? "text-zinc-900" : "text-zinc-400"
                          }`}
                        >
                          {s.replaceAll("_", " ")}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-end justify-between gap-2 border-t border-zinc-100 pt-3">
                  <ul className="space-y-0.5 text-xs text-zinc-700">
                    {order.items.map((item) => (
                      <li key={item.dish_id}>
                        {item.quantity}× {item.name} — ₹{item.line_total}
                      </li>
                    ))}
                  </ul>
                  {CANCELLABLE_STATUSES.has(order.status) && (
                    <button
                      onClick={() => handleCancel(order.order_id)}
                      className="rounded-lg border border-red-200 px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Cancel order
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
