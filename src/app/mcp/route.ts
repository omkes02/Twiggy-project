import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { createTwiggyMcpServer } from "@/lib/mcp/server";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleMcpRequest(req: Request): Promise<Response> {
  try {
    // Authenticate every MCP request strictly via Authorization: Bearer <token>
    const db = getDb();
    const { user } = await requireUserFromRequest(req, { bearerOnly: true }, db);

    const server = createTwiggyMcpServer(db, user);
    // Stateless Streamable HTTP transport works cleanly on serverless (no sticky session state)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      await transport.close();
      await server.close();
    }
  } catch (err) {
    return jsonError(err);
  }
}

export { handleMcpRequest as POST, handleMcpRequest as GET, handleMcpRequest as DELETE };
