import { beforeAll, describe, expect, it } from "vitest";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createSeededTestDb } from "./helpers/testDb";
import { createEvalUserWithToken, resolveUserByToken } from "@/lib/auth/session";
import { createTwiggyMcpServer } from "@/lib/mcp/server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

beforeAll(async () => {
  const ctx = await createSeededTestDb();
  db = ctx.db;
});

async function sendMcp(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  user: any,
  method: string,
  params: Record<string, unknown> = {},
) {
  const server = createTwiggyMcpServer(db, user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const req = new Request("http://localhost:3000/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const res = await transport.handleRequest(req);
    expect(res.status).toBe(200);
    return await res.json();
  } finally {
    await transport.close();
    await server.close();
  }
}

describe("MCP Streamable HTTP protocol (/mcp)", () => {
  it("lists exact 8 tools and runs search -> menu -> cart -> preview -> place -> track -> cancel", async () => {
    const { token } = await createEvalUserWithToken(
      { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 300 },
      db,
    );
    const resolved = await resolveUserByToken(token, db);
    expect(resolved).not.toBeNull();
    const user = resolved!.user;

    const listRes = await sendMcp(user, "tools/list");
    const toolNames = (listRes.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(toolNames).toEqual([
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);

    const search = await sendMcp(user, "tools/call", {
      name: "search_restaurants",
      arguments: { max_price_total: 300, max_eta_minutes: 30, min_spice: 3 },
    });
    const restList = search.result.structuredContent.restaurants;
    expect(restList.length).toBeGreaterThan(0);
    const dishId = restList[0].matching_dishes_preview[0].id;

    // get_menu on R001
    const menu = await sendMcp(user, "tools/call", {
      name: "get_menu",
      arguments: { restaurant_id: "R001" },
    });
    expect(menu.result.isError).toBeFalsy();
    expect(menu.result.structuredContent.restaurant.id).toBe("R001");

    // add_to_cart & view_cart
    const added = await sendMcp(user, "tools/call", {
      name: "add_to_cart",
      arguments: { dish_id: dishId, quantity: 1 },
    });
    expect(added.result.structuredContent.cart.items[0].dish_id).toBe(dishId);

    const viewed = await sendMcp(user, "tools/call", { name: "view_cart", arguments: {} });
    expect(viewed.result.structuredContent.cart.total).toBeLessThanOrEqual(300);

    // place_order blocked without valid confirmation_id
    const blocked = await sendMcp(user, "tools/call", {
      name: "place_order",
      arguments: { confirmation_id: "fake" },
    });
    expect(blocked.result.isError).toBe(true);

    // preview_order -> place_order -> track_order -> cancel_order
    const preview = await sendMcp(user, "tools/call", { name: "preview_order", arguments: {} });
    const confId = preview.result.structuredContent.confirmation_id;
    expect(confId).toMatch(/^cf_/);

    const placed = await sendMcp(user, "tools/call", {
      name: "place_order",
      arguments: { confirmation_id: confId },
    });
    expect(placed.result.isError).toBeFalsy();
    const orderId = placed.result.structuredContent.order_id;
    expect(orderId).toMatch(/^ord_/);

    const tracked = await sendMcp(user, "tools/call", {
      name: "track_order",
      arguments: { order_id: orderId },
    });
    expect(tracked.result.structuredContent.status).toBe("PLACED");

    const cancelled = await sendMcp(user, "tools/call", {
      name: "cancel_order",
      arguments: { order_id: orderId, reason: "MCP test cleanup" },
    });
    expect(cancelled.result.structuredContent.status).toBe("CANCELLED");
  });
});
