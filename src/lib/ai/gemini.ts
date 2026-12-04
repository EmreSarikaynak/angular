import "server-only";

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

export interface GeminiCall {
  model: string;
  system: string;
  contents: { role: "user" | "model"; parts: GeminiPart[] }[];
  temperature?: number;
  /** Verilirse yanıt yapılandırılmış JSON olarak istenir. */
  responseSchema?: unknown;
  maxOutputTokens?: number;
  timeoutMs?: number;
  /**
   * Düşünme seviyesi. Verilmezse modelin varsayılanı kullanılır (3.x Flash'ta "high": yavaş ve
   * düşünme belirteçleri çıktı fiyatından ücretlenir). Lite modeller zaten "minimal" düşünür.
   */
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  /** Görsel başına belirteç: low ≈ 280, medium ≈ 560, high (varsayılan) ≈ 1100. Piksel boyutundan bağımsızdır. */
  mediaResolution?: "low" | "medium" | "high";
}

export interface GeminiResult {
  text: string;
  inputTokens: number;
  /** inputTokens içindeki örtük önbellekten gelen (indirimli) belirteçler. */
  cachedTokens: number;
  outputTokens: number;
  latencyMs: number;
  model: string;
}

export class GeminiError extends Error {
  constructor(
    public code: "not_configured" | "timeout" | "upstream" | "blocked" | "empty" | "quota" | "billing" | "overloaded" | "model_unavailable",
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export function geminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

const BASE = () => (process.env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");

const MEDIA_RESOLUTION = { low: "MEDIA_RESOLUTION_LOW", medium: "MEDIA_RESOLUTION_MEDIUM", high: "MEDIA_RESOLUTION_HIGH" } as const;

/** generateContent istek gövdesi (ölçüm betiği de aynı gövdeyi kullanır). */
export function buildRequestBody(call: GeminiCall) {
  return {
    systemInstruction: { parts: [{ text: call.system }] },
    contents: call.contents,
    generationConfig: {
      temperature: call.temperature ?? 0.2,
      maxOutputTokens: call.maxOutputTokens ?? 4096,
      ...(call.responseSchema ? { responseMimeType: "application/json", responseSchema: call.responseSchema } : {}),
      ...(call.thinkingLevel ? { thinkingConfig: { thinkingLevel: call.thinkingLevel } } : {}),
      ...(call.mediaResolution ? { mediaResolution: MEDIA_RESOLUTION[call.mediaResolution] } : {}),
    },
  };
}

/** HTTP durumunu hata koduna çevirir. 402 ve 429'u yeniden denemek işe yaramaz. */
export function errorCodeForStatus(status: number, body = ""): GeminiError["code"] {
  if (status === 402) return "billing"; // ön ödemeli kredi bitti
  if (status === 429) return "quota";
  if (status === 503) return "overloaded"; // "model is currently experiencing high demand"
  if (status === 404 || (status === 400 && /model|not (found|supported)/i.test(body))) return "model_unavailable";
  return "upstream";
}

async function once(call: GeminiCall): Promise<GeminiResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("not_configured", "GEMINI_API_KEY is not set");

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), call.timeoutMs ?? 45_000);
  let res: Response;
  try {
    res = await fetch(`${BASE()}/v1beta/models/${encodeURIComponent(call.model)}:generateContent`, {
      method: "POST",
      // Anahtar yalnızca sunucuda, başlıkta gönderilir; URL'ye ya da istemciye asla yazılmaz.
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: controller.signal,
      body: JSON.stringify(buildRequestBody(call)),
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new GeminiError("timeout", "Gemini request timed out");
    throw new GeminiError("upstream", `Gemini request failed: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new GeminiError(errorCodeForStatus(res.status, body), `Gemini HTTP ${res.status}: ${body.slice(0, 500)}`, res.status);
  }

  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
  };
  if (json.promptFeedback?.blockReason) throw new GeminiError("blocked", `Blocked: ${json.promptFeedback.blockReason}`);
  const cand = json.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  const u = json.usageMetadata ?? {};
  if (!text) throw new GeminiError(cand?.finishReason === "SAFETY" ? "blocked" : "empty", `Empty response (${cand?.finishReason ?? "unknown"})`);
  // Çıktı sınırında kesilmiş JSON ayrıştırılamaz; "boş" sayılır (ücretlendirildiği için belirteçler hataya eklenir).
  if (cand?.finishReason === "MAX_TOKENS" && call.responseSchema) {
    throw Object.assign(new GeminiError("empty", "Truncated response (MAX_TOKENS)"), { usage: { inputTokens: u.promptTokenCount ?? 0, cachedTokens: u.cachedContentTokenCount ?? 0, outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } });
  }

  return {
    model: call.model,
    text,
    inputTokens: u.promptTokenCount ?? 0,
    cachedTokens: u.cachedContentTokenCount ?? 0,
    // Düşünme belirteçleri çıktı fiyatından ücretlendirilir.
    outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    latencyMs: Date.now() - started,
  };
}

/**
 * Yalnızca ücretlendirilmeyen, hızlı dönen geçici hatalarda (ağ hatası, 5xx, 503 aşırı yük) aynı modeli bir kez
 * yeniden dener; iki deneme birlikte `timeoutMs` süresini aşmaz. Zaman aşımı ve boş/kesik yanıt burada yeniden
 * denenmez (ücretlendirilmiş olabilir); ne yapılacağına çağıran karar verir.
 */
export function generate(call: GeminiCall): Promise<GeminiResult> {
  return withTransientRetry(call, once);
}

/** generate()'in yeniden deneme kuralı; ölçüm betiği de farklı bir anahtarla aynı kuralı kullanır. */
export async function withTransientRetry(call: GeminiCall, send: (c: GeminiCall) => Promise<GeminiResult>): Promise<GeminiResult> {
  const started = Date.now();
  try {
    return await send(call);
  } catch (e) {
    const err = e as GeminiError;
    // 503 ("high demand") ve 5xx hızlı döner ve ücretlendirilmez: kısa beklemeyle aynı modeli bir kez daha dene.
    const retryable = err.code === "overloaded" || (err.code === "upstream" && (!err.status || err.status >= 500));
    const left = (call.timeoutMs ?? 45_000) - (Date.now() - started) - 800;
    if (!retryable || left < 5_000) throw e;
    await new Promise((r) => setTimeout(r, 800));
    return send({ ...call, timeoutMs: left });
  }
}

/** Ücretlendirilmiş ama kullanılamayan bir yanıtın (ör. kesik JSON) belirteçleri. */
export function billedUsage(e: unknown): { inputTokens: number; cachedTokens: number; outputTokens: number } | null {
  return (e as { usage?: { inputTokens: number; cachedTokens: number; outputTokens: number } })?.usage ?? null;
}

/** Model bazen JSON'u ```json bloğu içinde döndürebilir; güvenli ayrıştır. */
export function parseJsonLoose(text: string): unknown {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("invalid_json");
  }
}
