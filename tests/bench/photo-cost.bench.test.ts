/**
 * Fotoğrafla yemek analizi: eski akış ile yeni akışın gerçek Gemini API'siyle karşılaştırması.
 *
 * YALNIZCA sentetik ya da herkese açık demo görselleriyle çalıştırın; gerçek kullanıcı fotoğrafı kullanmayın.
 * Anahtar sunucudan ayrı bir değişkenden okunur (GEMINI_BENCH_API_KEY); ücretsiz bir proje anahtarı verilebilir.
 * Uygulama sunucusu bu değişkeni hiçbir zaman okumaz.
 *
 *   GEMINI_BENCH_API_KEY=... BENCH_DIR=/yol/gorseller BENCH_OUT=/yol/sonuc.json \
 *     npx vitest run --config vitest.bench.config.mts tests/bench/photo-cost.bench.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { analyzeMeal, buildAnalysisCall } from "@/lib/ai/analyze";
import { buildRequestBody, errorCodeForStatus, GeminiError, parseJsonLoose, withTransientRetry, type GeminiCall, type GeminiResult } from "@/lib/ai/gemini";
import { summarizeCalls, type CallUsage } from "@/lib/ai/guard";
import { postProcessAnalysis } from "@/lib/ai/postprocess";
import { defaultSettings } from "@/lib/settings";
import type { AnalysisResult } from "@/lib/types";
import cases from "./cases.json";

const KEY = process.env.GEMINI_BENCH_API_KEY;
const DIR = process.env.BENCH_DIR;
const PARALLEL = Number(process.env.BENCH_PARALLEL ?? 3);

/** Yalnızca ölçüm anahtarıyla çalışan, üretimdeki istek gövdesinin ve yeniden deneme kuralının aynısını kullanan çağrı. */
async function sendOnce(call: GeminiCall): Promise<GeminiResult> {
  const t = Date.now();
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${call.model}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(call.timeoutMs ?? 45_000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY! },
      body: JSON.stringify(buildRequestBody(call)),
    });
  } catch (e) {
    throw new GeminiError((e as Error).name === "TimeoutError" ? "timeout" : "upstream", (e as Error).message);
  }
  if (!res.ok) {
    const body = await res.text();
    throw new GeminiError(errorCodeForStatus(res.status, body), `HTTP ${res.status}`, res.status);
  }
  const j = await res.json();
  const c = j.candidates?.[0];
  const u = j.usageMetadata ?? {};
  const text = (c?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? "").join("");
  const usage = { inputTokens: u.promptTokenCount ?? 0, cachedTokens: u.cachedContentTokenCount ?? 0, outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
  if (!text || (c?.finishReason === "MAX_TOKENS" && call.responseSchema)) throw Object.assign(new GeminiError("empty", String(c?.finishReason)), { usage });
  return { model: call.model, text, ...usage, latencyMs: Date.now() - t };
}

/** Eski akış: tek model (3.8 Flash, varsayılan yüksek düşünme), 45 sn zaman aşımı, zaman aşımı/boş/5xx'te bir kez yeniden deneme. */
async function oldPipeline(file: string, img: string) {
  const s = defaultSettings();
  const call: GeminiCall = { ...buildAnalysisCall({ kind: "photo", lang: "tr", image: { data: img, mimeType: "image/jpeg" } }, s.gemini_model, { ...s, gemini_thinking_level: "default" }), timeoutMs: 45_000 };
  // Eski istem: belirsiz porsiyon kuralı eklenmeden önceki hâli.
  const userPart = call.contents[0].parts.at(-1)!;
  userPart.text = userPart.text!.replace(/If nothing in the photo shows the scale[^\n]*\n/, "");
  const calls: CallUsage[] = [];
  const t = Date.now();
  let requests = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      requests++;
      const out = await sendOnce(call);
      calls.push(out);
      try {
        return { file, result: postProcessAnalysis(parseJsonLoose(out.text), "photo", "tr"), calls, requests, ms: Date.now() - t, error: null };
      } catch {
        return { file, result: null, calls, requests, ms: Date.now() - t, error: "invalid_ai_response" };
      }
    } catch (e) {
      const err = e as GeminiError & { usage?: CallUsage };
      if (err.usage) calls.push({ ...err.usage, model: call.model, latencyMs: 0 });
      const retry = err.code === "timeout" || err.code === "empty" || err.code === "overloaded" || (err.code === "upstream" && (!err.status || err.status >= 500));
      // Vercel 60 sn sınırı: ilk deneme 45 sn'yi bulduysa ikinci deneme yanıt veremeden işlev sonlanır.
      if (!retry || attempt === 1 || Date.now() - t > 15_000) return { file, result: null, calls, requests, ms: Date.now() - t, error: err.code ?? err.message };
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  return { file, result: null, calls, requests, ms: Date.now() - t, error: "unknown" };
}

/** flow "main": yeni kod, ama fotoğraf modeli ana modele eşit (3.8 Flash, düşük düşünme) — kalite karşılaştırması için. */
async function newPipeline(file: string, img: string, mainOnly = false) {
  const s = mainOnly ? { ...defaultSettings(), gemini_photo_model: defaultSettings().gemini_model, gemini_fallback_model: "" } : defaultSettings();
  const t = Date.now();
  const calls: CallUsage[] = [];
  let requests = 0;
  const gen = async (c: GeminiCall) => {
    try {
      const out = await withTransientRetry(c, (cc) => {
        requests++;
        return sendOnce(cc);
      });
      calls.push(out);
      return out;
    } catch (e) {
      const u = (e as { usage?: Omit<CallUsage, "model" | "latencyMs"> }).usage;
      if (u) calls.push({ ...u, model: c.model, latencyMs: 0 });
      throw e;
    }
  };
  try {
    const out = await analyzeMeal({ kind: "photo", lang: "tr", image: { data: img, mimeType: "image/jpeg" } }, s, gen);
    return { file, result: out.result, calls, requests, ms: Date.now() - t, error: null, escalation: out.escalation };
  } catch (e) {
    return { file, result: null, calls, requests, ms: Date.now() - t, error: (e as GeminiError).code ?? (e as Error).message };
  }
}

function score(file: string, r: AnalysisResult | null) {
  const c = (cases.cases as Record<string, { food: boolean; items: string[][]; kcal_ref: number | null; ambiguous?: boolean }>)[file];
  if (!r) return { ok: false };
  const names = r.items.map((i) => i.name.toLocaleLowerCase("tr")).join(" | ");
  const found = c.items.filter((alts) => alts.some((a) => names.includes(a))).length;
  const kcal = Math.round(r.items.reduce((a, i) => a + i.kcal, 0));
  return {
    ok: true,
    food_ok: r.is_food === c.food,
    recall: c.items.length ? found / c.items.length : 1,
    kcal,
    kcal_err: c.kcal_ref ? Math.abs(kcal - c.kcal_ref) / c.kcal_ref : null,
    asked: r.needs_clarification,
    ambiguous: !!c.ambiguous,
    names,
  };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

it.skipIf(!KEY || !DIR)("eski ve yeni fotoğraf analizi akışı", async () => {
  const s = defaultSettings();
  const files = fs.readdirSync(DIR!).filter((f) => f in cases.cases).sort();
  const images = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(DIR!, f)).toString("base64")]));
  const which = (process.env.BENCH_FLOWS ?? "old,new").split(",");
  const report: Record<string, unknown> = {};
  for (const flow of which) {
    const rows = await pool(files, PARALLEL, (f) => (flow === "old" ? oldPipeline(f, images[f]) : newPipeline(f, images[f], flow === "main")));
    report[flow] = rows.map((r) => ({ ...r, result: undefined, usage: summarizeCalls(r.calls, s), n_calls: r.calls.length, score: score(r.file, r.result) }));
  }
  fs.writeFileSync(process.env.BENCH_OUT ?? "bench-result.json", JSON.stringify(report, null, 1));
}, 1_800_000);
