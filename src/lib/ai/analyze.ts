import type { AppSettings } from "../settings";
import type { AnalysisResult } from "../types";
import { billedUsage, GeminiError, parseJsonLoose, type GeminiCall, type GeminiResult } from "./gemini";
import type { CallUsage } from "./guard";
import { postProcessAnalysis, type AnalysisKind } from "./postprocess";
import { labelPrompt, photoPrompt, textPrompt } from "./prompts";
import { ANALYSIS_RESPONSE_SCHEMA } from "./schemas";

export interface AnalyzeInput {
  kind: AnalysisKind;
  lang: "tr" | "en";
  text?: string;
  hint?: string;
  image?: { data: string; mimeType: string };
}

/** Pahalı modele geçişin gerekçesi (yalnızca teknik ölçüm için kaydedilir). */
export type EscalationReason = "unreadable" | "primary_unavailable" | "ambiguous_after_hint";

export interface AnalyzeOutcome {
  result: AnalysisResult;
  calls: CallUsage[];
  escalation: EscalationReason | null;
}

type Generate = (call: GeminiCall) => Promise<GeminiResult>;

/** Tek deneme için üst sınır ve tüm isteğin süre bütçesi (Vercel işlevi 60 sn'de sonlanır). */
export const ATTEMPT_TIMEOUT_MS = 24_000;
export const TOTAL_BUDGET_MS = 52_000;

export interface ModelPlan {
  primary: string;
  /** İlk deneme başarısızsa en fazla bir kez denenecek model; null = yok. */
  second: string | null;
  /** İkinci model daha pahalı bir yükseltme mi (fotoğraf), yoksa aynı/daha ucuz bir yedek mi (diğerleri)? */
  secondIsEscalation: boolean;
}

/**
 * Fotoğraf: ucuz model (Lite) önce; gerekçeli durumda ana modele bir kez yükseltilir.
 * Metin/etiket: ana model; yalnızca ana model aşırı yüklüyse ya da bulunamıyorsa yedek model bir kez denenir.
 * Hepsi aynı ücretli projede, aynı anahtarla çalışır.
 */
export function modelPlan(kind: AnalysisKind, s: Pick<AppSettings, "gemini_model" | "gemini_photo_model" | "gemini_fallback_model">): ModelPlan {
  if (kind === "photo" && s.gemini_photo_model && s.gemini_photo_model !== s.gemini_model) {
    return { primary: s.gemini_photo_model, second: s.gemini_model, secondIsEscalation: true };
  }
  const fb = s.gemini_fallback_model && s.gemini_fallback_model !== s.gemini_model ? s.gemini_fallback_model : null;
  return { primary: s.gemini_model, second: fb, secondIsEscalation: false };
}

/** Ana model için düşünme seviyesi; diğer modellerde (Lite) varsayılan bırakılır. */
export function thinkingFor(model: string, s: Pick<AppSettings, "gemini_model" | "gemini_thinking_level">): GeminiCall["thinkingLevel"] {
  return model === s.gemini_model && s.gemini_thinking_level !== "default" ? s.gemini_thinking_level : undefined;
}

export function buildAnalysisCall(input: AnalyzeInput, model: string, s: Pick<AppSettings, "gemini_model" | "gemini_thinking_level" | "gemini_temperature">): GeminiCall {
  const prompt = input.kind === "photo" ? photoPrompt(input.lang, input.hint) : input.kind === "label" ? labelPrompt(input.lang, input.hint) : textPrompt(input.lang, input.text ?? "", input.hint);
  return {
    model,
    system: prompt.system,
    temperature: s.gemini_temperature,
    responseSchema: ANALYSIS_RESPONSE_SCHEMA,
    // Ayrıntılı bir tabak ~1.000 belirteç tutar; sınır kesik JSON'u önler ama sınırsız harcamayı da engeller.
    maxOutputTokens: 4096,
    thinkingLevel: thinkingFor(model, s),
    timeoutMs: ATTEMPT_TIMEOUT_MS,
    contents: [
      {
        role: "user",
        parts: [...(input.image ? [{ inlineData: { mimeType: input.image.mimeType, data: input.image.data } }] : []), { text: prompt.user }],
      },
    ],
  };
}

const usageOf = (out: GeminiResult): CallUsage => ({ model: out.model, inputTokens: out.inputTokens, cachedTokens: out.cachedTokens, outputTokens: out.outputTokens, latencyMs: out.latencyMs });

type Attempt = { ok: true; result: AnalysisResult } | { ok: false; error: GeminiError | Error; reason: "unreadable" | "unavailable" | "timeout" | "fatal" };

/**
 * Bir analiz isteği: en fazla iki model çağrısı. Belirsiz sonuç önce kullanıcıya sorulur (needs_clarification);
 * pahalı modele yalnızca şu gerekçelerle, en fazla bir kez geçilir:
 * - ilk yanıt okunamadı (şemaya uymuyor, boş ya da kesik),
 * - ilk model bulunamıyor ya da aşırı yüklü (503, kısa bir yeniden denemeden sonra),
 * - kullanıcı düzeltme yazdığı hâlde sonuç hâlâ belirsiz.
 * Kredi/kota bitmesi ve güvenlik engeli yükseltme gerekçesi değildir (aynı projede başka model de aynı sonucu verir).
 * Ucuz model zaman aşımına uğrarsa aynı ucuz model bir kez daha denenir. Metin/etikette ana model zaman aşımına
 * uğrar ya da aşırı yüklüyse (daha ucuz) yedek model bir kez denenir.
 */
/** `calls` dışarıdan verilirse hata durumunda da (ücretlendirilmiş) çağrılar maliyet kaydı için okunabilir. */
export async function analyzeMeal(input: AnalyzeInput, s: AppSettings, generate: Generate, calls: CallUsage[] = []): Promise<AnalyzeOutcome> {
  const plan = modelPlan(input.kind, s);
  const started = Date.now();

  const attempt = async (model: string): Promise<Attempt> => {
    const left = TOTAL_BUDGET_MS - (Date.now() - started);
    if (left < 6_000) return { ok: false, error: new GeminiError("timeout", "Time budget exhausted"), reason: "fatal" };
    let out: GeminiResult;
    try {
      out = await generate({ ...buildAnalysisCall(input, model, s), timeoutMs: Math.min(ATTEMPT_TIMEOUT_MS, left) });
    } catch (e) {
      const err = e as GeminiError;
      const billed = billedUsage(e);
      if (billed) calls.push({ model, ...billed, latencyMs: 0 });
      if (err.code === "empty") return { ok: false, error: err, reason: "unreadable" };
      if (err.code === "overloaded" || err.code === "model_unavailable") return { ok: false, error: err, reason: "unavailable" };
      if (err.code === "timeout") return { ok: false, error: err, reason: "timeout" };
      return { ok: false, error: err, reason: "fatal" };
    }
    calls.push(usageOf(out));
    try {
      return { ok: true, result: postProcessAnalysis(parseJsonLoose(out.text), input.kind, input.lang) };
    } catch {
      return { ok: false, error: new Error("invalid_ai_response"), reason: "unreadable" };
    }
  };

  let first = await attempt(plan.primary);
  // Ucuz fotoğraf modeli takıldıysa: pahalı modele değil, aynı ucuz modele bir kez daha (genelde 1-3 sn'de yanıtlar).
  if (!first.ok && first.reason === "timeout" && plan.secondIsEscalation) first = await attempt(plan.primary);
  let escalation: EscalationReason | null = null;
  if (first.ok) {
    const stillAmbiguous = plan.secondIsEscalation && !!input.hint && first.result.is_food && first.result.needs_clarification;
    if (!stillAmbiguous) return { result: first.result, calls, escalation: null };
    escalation = "ambiguous_after_hint";
  } else if (first.reason === "fatal" || !plan.second) {
    throw first.error;
  } else if (first.reason === "timeout" && plan.secondIsEscalation) {
    throw first.error; // iki kez zaman aşımı: daha yavaş, pahalı modelle denemek bütçeye sığmaz
  } else {
    escalation = first.reason === "unreadable" ? "unreadable" : "primary_unavailable";
  }
  // Okunamayan yanıtı aynı (ucuz olmayan) ana modelle tekrarlamanın faydası yok; yalnızca farklı modele geçilir.
  if (!plan.second || (first.ok === false && first.reason === "unreadable" && !plan.secondIsEscalation)) {
    if (first.ok) return { result: first.result, calls, escalation: null };
    throw first.error;
  }

  const second = await attempt(plan.second);
  if (second.ok) return { result: second.result, calls, escalation };
  // Belirsiz ama geçerli ilk sonuç, başarısız yükseltmeden iyidir: kullanıcı gramajları elle düzeltebilir.
  if (first.ok) return { result: first.result, calls, escalation };
  throw second.error;
}
