import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { analyzeMeal, buildAnalysisCall, modelPlan, thinkingFor } from "@/lib/ai/analyze";
import { buildRequestBody, errorCodeForStatus, GeminiError, type GeminiCall, type GeminiResult } from "@/lib/ai/gemini";
import { CACHED_INPUT_FACTOR, estimateCost, isPending, summarizeCalls } from "@/lib/ai/guard";
import { localAnalysis, parseLocalMeal } from "@/lib/ai/local-match";
import { prepareImage, stripJpegMetadata, stripPngMetadata } from "@/lib/ai/image-prep";
import { defaultSettings, settingsSchema, type AppSettings } from "@/lib/settings";

const S: AppSettings = { ...defaultSettings(), gemini_model: "main-model", gemini_photo_model: "lite-model", gemini_fallback_model: "lite-model", gemini_thinking_level: "low" };

const item = { name: "Pilav", grams: 150, kcal: 248, protein_g: 4.4, carbs_g: 45, fat_g: 5.7, sugar_g: 0.2, fiber_g: 0.8, salt_g: 0.9, confidence: 0.9 };
const good = JSON.stringify({ is_food: true, dish_name: "Pilav", items: [item], overall_confidence: 0.9, needs_clarification: false });
const vague = JSON.stringify({ is_food: true, dish_name: "Pilav", items: [{ ...item, confidence: 0.3 }], overall_confidence: 0.4, needs_clarification: true, clarification_question: "Ne kadar?" });

/** Sırayla verilen yanıtları döndüren sahte Gemini; çağrılan modelleri kaydeder. */
function fakeGemini(answers: (string | GeminiError)[]) {
  const models: string[] = [];
  const gen = async (call: GeminiCall): Promise<GeminiResult> => {
    models.push(call.model);
    const a = answers.shift();
    if (a === undefined) throw new Error("beklenmeyen çağrı");
    if (a instanceof GeminiError) throw a;
    return { model: call.model, text: a, inputTokens: 3000, cachedTokens: 0, outputTokens: 500, latencyMs: 10 };
  };
  return { gen, models };
}
const photo = { kind: "photo" as const, lang: "tr" as const, image: { data: "x".repeat(200), mimeType: "image/jpeg" } };

describe("model planı", () => {
  it("fotoğraf önce ucuz modelle, yükseltme ana modele", () => {
    expect(modelPlan("photo", S)).toEqual({ primary: "lite-model", second: "main-model", secondIsEscalation: true });
  });
  it("metin/etiket ana modelle; yedek yalnızca aşırı yük için", () => {
    expect(modelPlan("text", S)).toEqual({ primary: "main-model", second: "lite-model", secondIsEscalation: false });
    expect(modelPlan("label", { ...S, gemini_fallback_model: "" }).second).toBeNull();
  });
  it("fotoğraf modeli ana modelle aynıysa yükseltme yok", () => {
    expect(modelPlan("photo", { ...S, gemini_photo_model: "main-model" }).secondIsEscalation).toBe(false);
  });
  it("düşünme seviyesi yalnızca ana modele uygulanır", () => {
    expect(thinkingFor("main-model", S)).toBe("low");
    expect(thinkingFor("lite-model", S)).toBeUndefined();
    expect(thinkingFor("main-model", { ...S, gemini_thinking_level: "default" })).toBeUndefined();
  });
  it("istek gövdesi JSON şemasını korur, düşünme ve çözünürlük ayarını taşır", () => {
    const body = buildRequestBody({ ...buildAnalysisCall(photo, "main-model", S), mediaResolution: "medium" });
    expect(body.generationConfig).toMatchObject({ responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" }, mediaResolution: "MEDIA_RESOLUTION_MEDIUM" });
    expect(body.generationConfig.responseSchema).toBeTruthy();
    expect(buildRequestBody(buildAnalysisCall(photo, "lite-model", S)).generationConfig).not.toHaveProperty("thinkingConfig");
  });
});

describe("fotoğraf analizi: yükseltme kuralları", () => {
  it("iyi sonuç: tek çağrı, yükseltme yok", async () => {
    const f = fakeGemini([good]);
    const r = await analyzeMeal(photo, S, f.gen);
    expect(f.models).toEqual(["lite-model"]);
    expect(r.escalation).toBeNull();
    expect(r.result.items[0].name).toBe("Pilav");
  });
  it("belirsiz sonuç önce kullanıcıya sorulur (yükseltme yok)", async () => {
    const f = fakeGemini([vague]);
    const r = await analyzeMeal(photo, S, f.gen);
    expect(f.models).toEqual(["lite-model"]);
    expect(r.result.needs_clarification).toBe(true);
  });
  it("kullanıcı düzeltmesine rağmen belirsizse ana modele bir kez geçilir", async () => {
    const f = fakeGemini([vague, good]);
    const r = await analyzeMeal({ ...photo, hint: "1 kase" }, S, f.gen);
    expect(f.models).toEqual(["lite-model", "main-model"]);
    expect(r.escalation).toBe("ambiguous_after_hint");
    expect(r.result.needs_clarification).toBe(false);
  });
  it("okunamayan yanıt: ana modele bir kez geçilir", async () => {
    const f = fakeGemini(["{bozuk", good]);
    const r = await analyzeMeal(photo, S, f.gen);
    expect(f.models).toEqual(["lite-model", "main-model"]);
    expect(r.escalation).toBe("unreadable");
    expect(r.calls).toHaveLength(2);
  });
  it("en fazla bir yükseltme: ikisi de okunamazsa hata (ücretlenen çağrılar yine kaydedilir)", async () => {
    const f = fakeGemini(["{bozuk", "{yine bozuk"]);
    const calls: Parameters<typeof analyzeMeal>[3] = [];
    await expect(analyzeMeal(photo, S, f.gen, calls)).rejects.toThrow("invalid_ai_response");
    expect(f.models).toHaveLength(2);
    expect(calls!.map((c) => c.model)).toEqual(["lite-model", "main-model"]);
  });
  it("kredi bitti (402) ya da kota (429): yükseltme yok, başka modele/projeye gidilmez", async () => {
    for (const code of ["billing", "quota", "blocked"] as const) {
      const f = fakeGemini([new GeminiError(code, code)]);
      await expect(analyzeMeal(photo, S, f.gen)).rejects.toMatchObject({ code });
      expect(f.models).toEqual(["lite-model"]);
    }
  });
  it("ucuz model aşırı yüklü ya da yoksa ana model bir kez denenir", async () => {
    const f = fakeGemini([new GeminiError("model_unavailable", "404", 404), good]);
    expect((await analyzeMeal(photo, S, f.gen)).escalation).toBe("primary_unavailable");
  });
  it("yükseltme başarısızsa geçerli ama belirsiz ilk sonuç döner", async () => {
    const f = fakeGemini([vague, new GeminiError("overloaded", "503", 503)]);
    const r = await analyzeMeal({ ...photo, hint: "az" }, S, f.gen);
    expect(r.result.needs_clarification).toBe(true);
  });
  it("metin: ana model aşırı yüklüyse yedek; okunamazsa tekrar yok", async () => {
    const t = { kind: "text" as const, lang: "tr" as const, text: "bir tabak pilav" };
    const a = fakeGemini([new GeminiError("overloaded", "503", 503), good]);
    expect((await analyzeMeal(t, S, a.gen)).result.is_food).toBe(true);
    expect(a.models).toEqual(["main-model", "lite-model"]);
    const b = fakeGemini(["{bozuk"]);
    await expect(analyzeMeal(t, S, b.gen)).rejects.toThrow();
    expect(b.models).toEqual(["main-model"]);
  });
});

describe("hata kodları", () => {
  it("HTTP durumu → kod", () => {
    expect(errorCodeForStatus(402)).toBe("billing");
    expect(errorCodeForStatus(429)).toBe("quota");
    expect(errorCodeForStatus(503)).toBe("overloaded");
    expect(errorCodeForStatus(404)).toBe("model_unavailable");
    expect(errorCodeForStatus(400, "models/x is not found")).toBe("model_unavailable");
    expect(errorCodeForStatus(400, "Invalid JSON payload")).toBe("upstream");
    expect(errorCodeForStatus(500)).toBe("upstream");
  });
});

describe("maliyet", () => {
  it("model bazında fiyat; ana model panel fiyatını kullanır", () => {
    const s = { ...S, price_input_per_m: 1, price_output_per_m: 2, model_prices: { "lite-model": { input: 0.25, output: 1.5 } } };
    expect(estimateCost(1_000_000, 1_000_000, s, "lite-model")).toBeCloseTo(1.75);
    expect(estimateCost(1_000_000, 1_000_000, s, "main-model")).toBeCloseTo(3);
    expect(estimateCost(1_000_000, 0, s, "bilinmeyen")).toBeCloseTo(1);
  });
  it("örtük önbellekten gelen girdi indirimli", () => {
    const s = { ...S, price_input_per_m: 1, price_output_per_m: 0 };
    expect(estimateCost(1_000_000, 0, s, "main-model", 500_000)).toBeCloseTo(0.5 + 0.5 * CACHED_INPUT_FACTOR);
  });
  it("birden çok çağrı tek kayıtta toplanır", () => {
    const sum = summarizeCalls(
      [
        { model: "lite-model", inputTokens: 3000, cachedTokens: 0, outputTokens: 500, latencyMs: 5 },
        { model: "main-model", inputTokens: 3000, cachedTokens: 0, outputTokens: 700, latencyMs: 9 },
      ],
      S,
    );
    expect(sum).toMatchObject({ model: "lite-model>main-model", inputTokens: 6000, outputTokens: 1200, latencyMs: 14 });
    expect(sum.costUsd).toBeGreaterThan(0);
  });
  it("varsayılan ayarlar şemaya uyar", () => {
    expect(settingsSchema.safeParse(defaultSettings()).success).toBe(true);
    expect(defaultSettings().gemini_photo_model).toBe("gemini-3.1-flash-lite");
  });
  it("işleniyor işareti tanınır", () => {
    expect(isPending({ __pending: true })).toBe(true);
    expect(isPending({ is_food: true })).toBe(false);
    expect(isPending(null)).toBe(false);
  });
});

describe("besin tablosuyla yerel çözüm (Gemini çağrısı yok)", () => {
  it("gramajı ve adı kesin olan girdi yerelde hesaplanır", () => {
    const r = localAnalysis("150 g haşlanmış patates, simit 100 gr", "tr");
    expect(r?.items.map((i) => [i.name, i.grams, i.kcal, i.data_source])).toEqual([
      ["Haşlanmış patates", 150, 131, "reference"],
      ["Simit", 100, 300, "reference"],
    ]);
    expect(r?.needs_clarification).toBe(false);
  });
  it("parantezli adın kısa hâli de eşleşir", () => {
    expect(parseLocalMeal("200 g pirinç pilavı")?.[0].food.key).toBe("rice_pilaf");
  });
  it("tahmin gerektiren girdi yapay zekâya bırakılır", () => {
    for (const t of ["2 yumurta", "bir tabak pilav", "150 g ev yapımı karnıyarık", "patates", "150 g haşlanmış patates ve biraz salata"]) {
      expect(localAnalysis(t, "tr")).toBeNull();
    }
  });
});

describe("görsel hazırlama", () => {
  async function jpegWithExif() {
    return sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 200, g: 120, b: 40 } } })
      .jpeg()
      .withExif({ IFD0: { Make: "TestPhone", Copyright: "gizli" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "41/1 0/1 0/1" } })
      .toBuffer();
  }
  it("küçültür ve EXIF/konum bilgisini siler", async () => {
    const src = await jpegWithExif();
    expect((await sharp(src).metadata()).exif).toBeTruthy();
    const out = await prepareImage({ data: src.toString("base64"), mimeType: "image/jpeg" });
    const buf = Buffer.from(out.data, "base64");
    const meta = await sharp(buf).metadata();
    expect(out.via).toBe("sharp");
    expect(Math.max(meta.width!, meta.height!)).toBe(1280);
    expect(meta.exif).toBeUndefined();
    expect(buf.includes(Buffer.from("TestPhone"))).toBe(false);
  });
  it("küçük görsel büyütülmez", async () => {
    const small = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#888" } }).png().toBuffer();
    const out = await prepareImage({ data: small.toString("base64"), mimeType: "image/png" });
    expect((await sharp(Buffer.from(out.data, "base64")).metadata()).width).toBe(600);
  });
  it("bozuk görsel reddedilir", async () => {
    await expect(prepareImage({ data: Buffer.from("bu bir resim değil").toString("base64"), mimeType: "image/jpeg" })).rejects.toThrow("image_decode_failed");
    await expect(prepareImage({ data: Buffer.from("RIFF....WEBP").toString("base64"), mimeType: "image/webp" })).rejects.toThrow("image_decode_failed");
  });
  it("sonuna fazladan veri eklenmiş JPEG yine EXIF'siz gönderilir", async () => {
    const src = await jpegWithExif();
    const odd = Buffer.concat([src, src, Buffer.from("xyz")]);
    const out = await prepareImage({ data: odd.toString("base64"), mimeType: "image/jpeg" });
    expect(Buffer.from(out.data, "base64").includes(Buffer.from("TestPhone"))).toBe(false);
  });
  it("sharp yoksa yedek: JPEG'den EXIF bölümü çıkarılır, görüntü bozulmaz", async () => {
    const src = await jpegWithExif();
    const out = stripJpegMetadata(src);
    expect(out.includes(Buffer.from("Exif\0\0"))).toBe(false);
    expect(out.includes(Buffer.from("TestPhone"))).toBe(false);
    expect((await sharp(out).metadata()).width).toBe(2400);
    // Sona eklenmiş ikinci dosya (ve EXIF'i) de atılır.
    const tail = stripJpegMetadata(Buffer.concat([src, src]));
    expect(tail.includes(Buffer.from("TestPhone"))).toBe(false);
    expect(tail.length).toBe(out.length);
  });
  it("sharp yoksa yedek: PNG metin parçaları çıkarılır", async () => {
    const src = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).png().withMetadata().toBuffer();
    const out = stripPngMetadata(src);
    expect((await sharp(out).metadata()).width).toBe(10);
    expect(() => stripJpegMetadata(Buffer.from("xx"))).toThrow();
  });
});

describe("veri ayrımı", () => {
  it("sunucu kodu yalnızca ücretli projenin anahtarını kullanır (ücretsiz/ölçüm anahtarı yok)", () => {
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.tsx?$/.test(n) && files.push(join(d, n))));
    walk("src");
    const keys = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/process\.env\.(GEMINI_[A-Z_]+)/g)) keys.add(m[1]);
    expect([...keys].sort()).toEqual(["GEMINI_API_BASE_URL", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_PHOTO_MODEL"]);
  });
});

describe("zaman aşımı ve aşırı yük", () => {
  const photo2 = { kind: "photo" as const, lang: "tr" as const, image: { data: "x".repeat(200), mimeType: "image/jpeg" } };
  it("ucuz fotoğraf modeli takılırsa pahalıya değil, aynı ucuz modele bir kez daha gidilir", async () => {
    const f = fakeGemini([new GeminiError("timeout", "t"), good]);
    const r = await analyzeMeal(photo2, S, f.gen);
    expect(f.models).toEqual(["lite-model", "lite-model"]);
    expect(r.escalation).toBeNull();
  });
  it("iki kez zaman aşımı: pahalı model denenmez", async () => {
    const f = fakeGemini([new GeminiError("timeout", "t"), new GeminiError("timeout", "t")]);
    await expect(analyzeMeal(photo2, S, f.gen)).rejects.toMatchObject({ code: "timeout" });
    expect(f.models).toEqual(["lite-model", "lite-model"]);
  });
  it("metin: ana model zaman aşımında yedek modele bir kez geçilir", async () => {
    const f = fakeGemini([new GeminiError("timeout", "t"), good]);
    await analyzeMeal({ kind: "text", lang: "tr", text: "bir tabak pilav" }, S, f.gen);
    expect(f.models).toEqual(["main-model", "lite-model"]);
  });
  it("503 aynı modelde kısa beklemeyle bir kez yeniden denenir; 402/429 denenmez", async () => {
    const { withTransientRetry } = await import("@/lib/ai/gemini");
    const seq = (errs: GeminiError[]) => {
      let n = 0;
      return {
        send: async (c: GeminiCall) => {
          n++;
          const e = errs.shift();
          if (e) throw e;
          return { model: c.model, text: "ok", inputTokens: 1, cachedTokens: 0, outputTokens: 1, latencyMs: 1 };
        },
        count: () => n,
      };
    };
    const a = seq([new GeminiError("overloaded", "503", 503)]);
    await withTransientRetry({ model: "m", system: "", contents: [], timeoutMs: 20_000 }, a.send);
    expect(a.count()).toBe(2);
    for (const code of ["billing", "quota", "timeout", "empty"] as const) {
      const b = seq([new GeminiError(code, code)]);
      await expect(withTransientRetry({ model: "m", system: "", contents: [], timeoutMs: 20_000 }, b.send)).rejects.toMatchObject({ code });
      expect(b.count()).toBe(1);
    }
  });
});
