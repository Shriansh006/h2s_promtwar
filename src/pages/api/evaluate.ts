import type { APIRoute } from "astro";
import { createLLM } from "../../server/llm";
import { runPipeline } from "../../server/pipeline";
import type { SSEEvent } from "../../server/schemas";

export const POST: APIRoute = async ({ request }) => {
  let body: { id?: string; role?: string; resume?: string; transcript?: string; model?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400 });
  }

  const { id = "candidate", role = "Senior Backend Engineer", resume = "", transcript = "" } = body;
  if (!resume || !transcript) {
    return new Response(JSON.stringify({ error: "resume and transcript are required" }), { status: 400 });
  }

  const apiKey = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  const llm = createLLM(apiKey, { model: body.model });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: SSEEvent) => {
        controller.enqueue(encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
      };

      try {
        await runPipeline(llm, { id, role, resume, transcript }, { emit });
      } catch (err) {
        emit({ type: "error", message: (err as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
};