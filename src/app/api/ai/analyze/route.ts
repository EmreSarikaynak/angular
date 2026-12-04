import { createHash } from "node:crypto";
import { analyzeRequestSchema } from "@/lib/ai/schemas";
import { cacheKey, cacheSet, claimOrWait, guardAi, recordUsage, releaseClaim, summarizeCalls, type CallUsage } from "@/lib/ai/guard";
import { generate, type GeminiError } from "@/lib/ai/gemini";
import { analyzeMeal, modelPlan } from "@/lib/ai/analyze";
import { localAnalysis } from "@/lib/ai/local-match";
import { prepareImage } from "@/lib/ai/image-prep";
import { aiErrorResponse } from "@/lib/ai/run";
import { authenticate, json, logError } from "@/lib/supabase/server";
import type { AnalysisResult } from "@/lib/types";

export const maxDuration = 60;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const parsed = analyzeRequestSchema.safeParse(body);
  if (!parsed.success) return json({ error: "bad_request" }, 400);
  const input = parsed.data;
  const usageKind = `analyze_${input.kind}`;

  // Besin tablosuyla kesin çözülebilen yazılı kayıt: Gemini çağrılmaz, kota harcanmaz.
  if (input.kind === "text" && !input.hint) {
    const local = localAnalysis(input.text ?? "", input.lang);
    if (local) {
      if (!(await authenticate(req))) return json({ error: "unauthorized" }, 401);
      return json({ result: local, local: true });
    }
  }

  const guard = await guardAi(req, usageKind);
  if (!guard.ok) return guard.response;
  const { auth, settings, quota } = guard;
  const plan = modelPlan(input.kind, settings);

  // Özet, ham (istemcinin gönderdiği) görüntüden alınır; aynı dosyanın yeniden gönderimi aynı anahtarı verir.
  const imageHash = input.image ? createHash("sha256").update(input.image.data).digest("hex") : undefined;
  const key = cacheKey([
    "v3",
    input.kind,
    plan.primary,
    plan.second ?? "",
    input.lang,
    // Fotoğraf ve etiket kullanıcıya özeldir: sonuç yalnızca aynı kullanıcıya yeniden verilir.
    input.image ? auth.user.id : undefined,
    input.text?.toLowerCase().replace(/\s+/g, " "),
    imageHash,
    input.hint?.toLowerCase(),
  ]);

  const claim = await claimOrWait(key, input.kind, plan.primary, settings.cache_ttl_days);
  if ("hit" in claim) {
    await recordUsage({ userId: auth.user.id, kind: usageKind, model: plan.primary, cached: true });
    return json({ result: { ...(claim.hit as AnalysisResult), cached: true }, quota });
  }

  const calls: CallUsage[] = [];
  try {
    const image = input.image ? await prepareImage(input.image) : undefined;
    const outcome = await analyzeMeal({ ...input, image }, settings, generate, calls);
    const sum = summarizeCalls(calls, settings);
    await Promise.all([
      // Tek istek = tek kullanım kaydı (yükseltme kotadan ikinci kez düşmez); maliyet her modelin kendi fiyatıyla toplanır.
      recordUsage({ userId: auth.user.id, kind: usageKind, model: sum.model, inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, latencyMs: sum.latencyMs, costUsd: sum.costUsd }),
      cacheSet(key, input.kind, plan.primary, outcome.result),
    ]);
    return json({ result: outcome.result, quota: { ...quota, used: quota.used + 1, remaining: Math.max(0, quota.remaining - 1) } });
  } catch (e) {
    if (claim.claimed) await releaseClaim(key);
    if ((e as Error).message === "image_decode_failed") return json({ error: "image_decode_failed" }, 422);
    const err = e as GeminiError;
    const sum = summarizeCalls(calls, settings);
    await recordUsage({ userId: auth.user.id, kind: usageKind, model: sum.model ?? plan.primary, status: "error", inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, costUsd: sum.costUsd });
    // Yalnızca teknik bilgi: hata kodu, HTTP durumu, model. Fotoğraf, metin ya da model çıktısı loglanmaz.
    await logError("ai.analyze", err.code ? (err.message ?? "unknown") : (err.message === "invalid_ai_response" ? "Model yanıtı şemaya uymuyor" : "unknown"), { kind: input.kind, code: err.code ?? err.message, status: err.status, models: sum.model ?? plan.primary }, auth.user.id);
    return aiErrorResponse(err);
  }
}
