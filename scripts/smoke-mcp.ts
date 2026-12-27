/**
 * Standalone smoke test for any local or deployed Twiggy MCP server.
 * Usage: APP_URL=https://your-app.vercel.app npm run smoke:mcp
 */
export {};

const baseUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const mcpUrl = `${baseUrl}/mcp`;

async function rpc(token: string, method: string, params: Record<string, unknown> = {}, id = 1) {
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`MCP ${method} failed (${res.status}): ${text}`);
  return JSON.parse(text);
}

function parseToolPayload(rpcRes: Record<string, unknown>) {
  const result = rpcRes.result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: Array<{ text?: string }>;
  };
  if (result?.structuredContent) return { isError: Boolean(result.isError), data: result.structuredContent };
  const raw = result?.content?.[0]?.text ?? "{}";
  return { isError: Boolean(result?.isError), data: JSON.parse(raw) };
}

async function main() {
  console.log(`Smoke-testing Twiggy MCP at ${mcpUrl}`);

  // 1. Unauthenticated /mcp must return 401
  const unauth = await fetch(mcpUrl, { method: "POST" });
  if (unauth.status !== 401) throw new Error(`Expected 401 on unauth /mcp, got ${unauth.status}`);
  console.log("  [PASS] unauthenticated /mcp returns 401");

  // 2. Mint fresh eval user token via required contract
  const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 300,
    }),
  });
  if (!tokenRes.ok) throw new Error(`POST /api/eval/token failed: ${tokenRes.status}`);
  const { token } = (await tokenRes.json()) as { token: string };
  console.log("  [PASS] POST /api/eval/token minted bearer token");

  // 3. List all 8 required tools
  const toolsRes = await rpc(token, "tools/list", {}, 1);
  const names = (toolsRes.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
  const expected = [
    "add_to_cart",
    "cancel_order",
    "get_menu",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ];
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error(`Tool mismatch! Got ${JSON.stringify(names)}, expected ${JSON.stringify(expected)}`);
  }
  console.log("  [PASS] tools/list returns exact 8 tools");

  // 4. Test flagship constraints
  const search = parseToolPayload(
    await rpc(token, "tools/call", {
      name: "search_restaurants",
      arguments: { max_price_total: 300, max_eta_minutes: 30, min_spice: 3 },
    }, 2),
  );
  const firstRest = (search.data.restaurants as Array<{ id: string; matching_dishes_preview: Array<{ id: string }> }>)[0];
  if (!firstRest) throw new Error("No spicy veg peanut-free <=300 <=30m match in Bengaluru");
  const dishId = firstRest.matching_dishes_preview[0].id;
  console.log(`  [PASS] search_restaurants matched ${firstRest.id} / ${dishId}`);

  // 5. get_menu on R001
  const menu = parseToolPayload(
    await rpc(token, "tools/call", { name: "get_menu", arguments: { restaurant_id: "R001" } }, 3),
  );
  if (menu.isError) throw new Error(`get_menu R001 failed: ${JSON.stringify(menu.data)}`);
  console.log("  [PASS] get_menu R001 works");

  // 6. add_to_cart -> preview_order -> place_order (blocked without cf_) -> place_order -> track_order
  await rpc(token, "tools/call", { name: "add_to_cart", arguments: { dish_id: dishId, quantity: 1 } }, 4);
  const blocked = parseToolPayload(
    await rpc(token, "tools/call", { name: "place_order", arguments: { confirmation_id: "fake" } }, 5),
  );
  if (!blocked.isError) throw new Error("place_order should fail without valid confirmation_id!");
  console.log("  [PASS] place_order rejects invalid confirmation_id");

  const preview = parseToolPayload(await rpc(token, "tools/call", { name: "preview_order", arguments: {} }, 6));
  const confId = preview.data.confirmation_id as string;
  const placed = parseToolPayload(
    await rpc(token, "tools/call", {
      name: "place_order",
      arguments: { confirmation_id: confId, idempotency_key: "smoke-idem-1" },
    }, 7),
  );
  if (placed.isError) throw new Error(`place_order failed: ${JSON.stringify(placed.data)}`);
  const orderId = placed.data.order_id as string;
  console.log(`  [PASS] preview_order -> place_order succeeded (${orderId})`);

  const tracked = parseToolPayload(
    await rpc(token, "tools/call", { name: "track_order", arguments: { order_id: orderId } }, 8),
  );
  if (tracked.data.status !== "PLACED") {
    throw new Error(`Expected PLACED status, got ${tracked.data.status}`);
  }
  console.log(`  [PASS] track_order returned status ${tracked.data.status}`);
  console.log("All MCP smoke tests passed!");
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
