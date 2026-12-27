import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { trackOrder } from "@/lib/commerce/service";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** G3: SSE live order tracking stream powered by deterministic elapsed-time status. */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await requireUserFromRequest(req);
    const { id } = await context.params;
    const db = getDb();

    // Validate ownership before opening SSE stream
    const initial = await trackOrder(db, user, id);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let lastStatus = "";
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        lastStatus = initial.status;
        send(initial);

        if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
          controller.close();
          return;
        }

        // Poll deterministically up to ~3 min (well within serverless stream limits)
        let ticks = 0;
        const timer = setInterval(async () => {
          ticks++;
          try {
            const latest = await trackOrder(db, user, id);
            if (latest.status !== lastStatus) {
              lastStatus = latest.status;
              send(latest);
            }
            if (
              latest.status === "DELIVERED" ||
              latest.status === "CANCELLED" ||
              ticks >= 36
            ) {
              clearInterval(timer);
              controller.close();
            }
          } catch {
            clearInterval(timer);
            controller.close();
          }
        }, 5000);

        req.signal.addEventListener("abort", () => {
          clearInterval(timer);
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
