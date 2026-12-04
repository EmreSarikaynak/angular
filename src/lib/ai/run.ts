import "server-only";
import type { z } from "zod";
import { json, logError } from "../supabase/server";
import type { AppSettings } from "../settings";
import { cacheKey, cacheSet, claimOrWait, guardAi, recordUsage, releaseClaim, summarizeCalls, type CallUsage } from "./guard";
import { billedUsage, generate, GeminiError, parseJsonLoose, type GeminiCall, type GeminiPart, type GeminiResult } from "./gemini";
import { thinkingFor } from "./analyze";
import { prepareImage } from "./image-prep";

/** Yapay zekâ hata kodunu istemci yanıtına çevirir. Kredi/kota hatasında istemci elle kayıt seçeneğini gösterir. */
export function aiErrorResponse(err: { code?: string; message?: string }): Response {
  if (err.code === "timeout") return json({ error: "ai_timeout" }, 504);
  if (err.code === "quota" || err.code === "overloaded") return json({ error: "ai_busy" }, 503);
  if (err.code === "billing") return json({ error: "ai_unavailable" }, 503);
  if (err.code === "blocked") return json({ error: "ai_blocked" }, 422);
  if (err.code === "empty" || err.message === "invalid_ai_response") return json({ error: "invalid_ai_response" }, 502);
  return json({ error: "ai_error" }, 502);
}

/**
 * Ana model aşırı yüklüyse (503), bulunamıyorsa ya da süre içinde yanıt vermezse yedek modelle bir kez dener;
 * iki deneme birlikte `budgetMs` içinde kalır. Yedek aynı ücretli projededir (aynı anahtar); kredi/kota
 * hatasında başka bir yere yönlendirme yapılmaz.
 */
export async function generateWithFallback(call: GeminiCall, s: AppSettings, calls: CallUsage[], budgetMs = 54_000): Promise<GeminiResult> {
  const started = Date.now();
  const run = async (model: string, timeoutMs: number) => {
    try {
      const out = await generate({ ...call, model, timeoutMs, thinkingLevel: thinkingFor(model, s) });
      calls.push({ model, inputTokens: out.inputTokens, cachedTokens: out.cachedTokens, outputTokens: out.outputTokens, latencyMs: out.latencyMs });
      return out;
    } catch (e) {
      const billed = billedUsage(e);
      if (billed) calls.push({ model, ...billed, latencyMs: 0 });
      throw e;
    }
  };
  try {
    return await run(call.model, Math.min(call.timeoutMs ?? 30_000, budgetMs - 8_000));
  } catch (e) {
    const err = e as GeminiError;
    const fb = s.gemini_fallback_model;
    const left = budgetMs - (Date.now() - started);
    if ((err.code === "overloaded" || err.code === "model_unavailable" || err.code === "timeout") && fb && fb !== call.model && left >= 6_000) return run(fb, left);
    throw e;
  }
}

/**
 * Yapılandırılmış JSON döndüren bir Gemini çağrısının ortak akışı:
 * limit kontrolü → önbellek / eşzamanlı istek birleştirme → (görsel hazırlama) → çağrı → şema doğrulama → kullanım kaydı.
 */
export async function runStructured<T>(
  req: Request,
  opts: {
    kind: string;
    system: string;
    parts: GeminiPart[];
    responseSchema: unknown;
    validate: z.ZodType<T>;
    /** Verilirse sonuç önbelleklenir ve aynı anda gelen aynı istek tek çağrıya indirilir. */
    cacheParts?: (string | undefined)[];
    /** Önbellek anahtarına kullanıcı kimliği katılır (fotoğraf gibi kişiye özel girdiler). */
    perUser?: boolean;
    temperature?: number;
    maxOutputTokens?: number;
    /** Ana model için zaman aşımı (ms); aşılırsa kalan sürede yedek model bir kez denenir. */
    timeoutMs?: number;
    /** Görsellerin en uzun kenarı (menü gibi küçük yazılı görsellerde daha büyük tutulur). */
    imageMaxDim?: number;
  },
): Promise<Response> {
  const guard = await guardAi(req, opts.kind);
  if (!guard.ok) return guard.response;
  const { auth, settings, quota } = guard;
  const model = settings.gemini_model;
  const key = opts.cacheParts ? cacheKey(["v2", opts.kind, model, opts.perUser ? auth.user.id : undefined, ...opts.cacheParts]) : null;
  const claim = key ? await claimOrWait(key, opts.kind, model, settings.cache_ttl_days) : { claimed: false };
  if ("hit" in claim) {
    await recordUsage({ userId: auth.user.id, kind: opts.kind, model, cached: true });
    return json({ result: claim.hit, cached: true, quota });
  }
  const calls: CallUsage[] = [];
  const fail = async (err: { code?: string; message?: string; status?: number }, status: "error" = "error") => {
    if (key && claim.claimed) await releaseClaim(key);
    const sum = summarizeCalls(calls, settings);
    await recordUsage({ userId: auth.user.id, kind: opts.kind, model: sum.model ?? model, status, inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, costUsd: sum.costUsd });
    // Yalnızca teknik bilgi; model çıktısı, görsel ya da kullanıcı metni loglanmaz.
    await logError(`ai.${opts.kind}`, err.code ? (err.message ?? "unknown") : (err.message ?? "unknown"), { code: err.code ?? err.message, status: err.status, models: sum.model ?? model }, auth.user.id);
    return aiErrorResponse(err);
  };
  try {
    const parts = await Promise.all(opts.parts.map(async (p) => (p.inlineData ? { inlineData: await prepareImage(p.inlineData as Parameters<typeof prepareImage>[0], opts.imageMaxDim).then(({ data, mimeType }) => ({ data, mimeType })) } : p)));
    const out = await generateWithFallback(
      { model, system: opts.system, temperature: opts.temperature ?? settings.gemini_temperature, responseSchema: opts.responseSchema, maxOutputTokens: opts.maxOutputTokens, timeoutMs: opts.timeoutMs ?? ((opts.maxOutputTokens ?? 0) > 4096 ? 40_000 : 30_000), contents: [{ role: "user", parts }] },
      settings,
      calls,
    );
    let parsed: ReturnType<typeof opts.validate.safeParse>;
    try {
      parsed = opts.validate.safeParse(parseJsonLoose(out.text));
    } catch {
      parsed = { success: false } as ReturnType<typeof opts.validate.safeParse>;
    }
    if (!parsed.success) return fail({ message: "invalid_ai_response" });
    const sum = summarizeCalls(calls, settings);
    await recordUsage({ userId: auth.user.id, kind: opts.kind, model: sum.model, inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, latencyMs: sum.latencyMs, costUsd: sum.costUsd });
    if (key) await cacheSet(key, opts.kind, model, parsed.data);
    return json({ result: parsed.data, quota: { ...quota, used: quota.used + 1, remaining: Math.max(0, quota.remaining - 1) } });
  } catch (e) {
    if ((e as Error).message === "image_decode_failed") {
      if (key && claim.claimed) await releaseClaim(key);
      return json({ error: "image_decode_failed" }, 422);
    }
    return fail(e as GeminiError);
  }
}
