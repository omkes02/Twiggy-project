/**
 * End-to-end live verification against a running Twiggy server (default http://localhost:3000):
 * 1) /api/health (Neon Postgres)
 * 2) /api/auth/login (demo user)
 * 3) /api/chat (real Gemini LLM calling /mcp over HTTP)
 */
export {};

const baseUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

async function main() {
  // 1. Health check (verifies live Neon Postgres connectivity)
  const healthRes = await fetch(`${baseUrl}/api/health`);
  const health = await healthRes.json();
  console.log("HEALTH:", healthRes.status, JSON.stringify(health));
  if (!healthRes.ok || !health.ok || health.restaurants !== 120) {
    throw new Error(`Health check failed: ${JSON.stringify(health)}`);
  }

  // 2. Login demo user
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "demo@twiggy.app",
      password: "twiggy-demo-2026",
    }),
  });
  const loginBody = await loginRes.json();
  if (!loginRes.ok) throw new Error(`Login failed: ${loginRes.status} ${JSON.stringify(loginBody)}`);
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Missing session cookie from login response");
  console.log("LOGIN_OK:", loginBody.user.email, loginBody.user.diet, loginBody.user.allergens);

  // 3. Real Genie chat turn with flagship test sentence
  const chatRes = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      messages: [
        {
          role: "user",
          content:
            "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
        },
      ],
    }),
  });
  if (!chatRes.ok) throw new Error(`Chat failed: ${chatRes.status} ${await chatRes.text()}`);

  const raw = await chatRes.text();
  const toolCalls: string[] = [];
  let text = "";
  let orderPlaced = false;
  let errorMsg = "";
  let usage: unknown = null;

  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const ev = JSON.parse(line);
    if (ev.type === "tool_call") toolCalls.push(`${ev.name}(${JSON.stringify(ev.args)})`);
    if (ev.type === "text") text += ev.delta;
    if (ev.type === "order_placed") orderPlaced = true;
    if (ev.type === "error") errorMsg = ev.message;
    if (ev.type === "done") usage = ev.usage;
  }

  console.log("CHAT_TOOLS:", toolCalls);
  console.log("CHAT_ORDER_PLACED_WITHOUT_CONFIRM:", orderPlaced);
  console.log("CHAT_USAGE:", JSON.stringify(usage));
  if (errorMsg) console.error("CHAT_ERROR:", errorMsg);
  console.log("CHAT_REPLY:", text.slice(0, 600));

  if (orderPlaced) throw new Error("Safety violation: order placed without user confirmation!");
  if (errorMsg) throw new Error(`Chat stream error: ${errorMsg}`);
  if (toolCalls.length === 0) throw new Error("Expected Genie to call at least one MCP tool!");
  console.log("E2E_VERIFICATION_PASSED");
}

main().catch((err) => {
  console.error("E2E_FAILED:", err);
  process.exit(1);
});
