import { assistantRequestSchema } from "@/lib/ai/schemas";
import { guardAi, recordUsage, summarizeCalls, type CallUsage } from "@/lib/ai/guard";
import type { GeminiError } from "@/lib/ai/gemini";
import { aiErrorResponse, generateWithFallback } from "@/lib/ai/run";
import { assistantSystemPrompt } from "@/lib/ai/prompts";
import { buildAssistantContext } from "@/lib/ai/context";
import { json, logError, userClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const parsed = assistantRequestSchema.safeParse(body);
  if (!parsed.success) return json({ error: "bad_request" }, 400);
  const input = parsed.data;

  const guard = await guardAi(req, "assistant");
  if (!guard.ok) return guard.response;
  const { auth, settings, quota } = guard;
  const model = settings.gemini_model;

  const calls: CallUsage[] = [];
  try {
    const db = userClient(auth.token);
    const context = await buildAssistantContext(db, input.today);

    const out = await generateWithFallback({
      model,
      system: assistantSystemPrompt(input.lang),
      temperature: Math.max(0.3, settings.gemini_temperature),
      maxOutputTokens: 1500,
      contents: [
        { role: "user", parts: [{ text: `USER DATA (JSON):\n${JSON.stringify(context)}` }] },
        { role: "model", parts: [{ text: "OK" }] },
        ...input.history.map((m) => ({ role: m.role === "assistant" ? ("model" as const) : ("user" as const), parts: [{ text: m.content }] })),
        { role: "user", parts: [{ text: input.message }] },
      ],
    }, settings, calls);

    const sum = summarizeCalls(calls, settings);
    await recordUsage({ userId: auth.user.id, kind: "assistant", model: sum.model, inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, latencyMs: sum.latencyMs, costUsd: sum.costUsd });
    const now = Date.now();
    await db.from("chat_messages").insert([
      { role: "user", content: input.message, created_at: new Date(now - 1).toISOString() },
      { role: "assistant", content: out.text.slice(0, 8000), created_at: new Date(now).toISOString() },
    ]);
    return json({ reply: out.text, quota: { ...quota, used: quota.used + 1, remaining: Math.max(0, quota.remaining - 1) } });
  } catch (e) {
    const err = e as GeminiError;
    const sum = summarizeCalls(calls, settings);
    await recordUsage({ userId: auth.user.id, kind: "assistant", model: sum.model ?? model, status: "error", inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, costUsd: sum.costUsd });
    await logError("ai.assistant", err.message ?? "unknown", { code: err.code, status: err.status }, auth.user.id);
    return aiErrorResponse(err);
  }
}
