import "server-only";
import { z } from "zod";
import { adminClient } from "./supabase/server";

const modelName = z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/);

export const settingsSchema = z.object({
  ai_enabled: z.boolean(),
  /** Ana model: metin analizi, etiket, asistan, tarif, plan vb. ve fotoğraf analizinde gerekçeli yükseltme. */
  gemini_model: modelName,
  /** Fotoğrafla yemek analizinin ilk denemesi için (daha ucuz) model. Ana modelle aynıysa yükseltme yapılmaz. */
  gemini_photo_model: modelName,
  /**
   * Ana model aşırı yüklüyse (503) ya da bulunamıyorsa bir kez denenecek model. Aynı ücretli projede,
   * aynı anahtarla çağrılır; kullanıcı verisi hiçbir koşulda başka (ör. ücretsiz) projeye gönderilmez. Boş = kapalı.
   */
  gemini_fallback_model: z.union([modelName, z.literal("")]),
  /** Ana model için düşünme seviyesi. "default" = modelin varsayılanı (3.x Flash'ta yüksek; pahalı ve yavaş). */
  gemini_thinking_level: z.enum(["default", "low", "medium", "high"]),
  gemini_temperature: z.number().min(0).max(1),
  default_daily_ai_limit: z.number().int().min(0).max(10000),
  premium_daily_ai_limit: z.number().int().min(0).max(10000),
  per_minute_limit: z.number().int().min(1).max(120),
  price_input_per_m: z.number().min(0).max(1000),
  price_output_per_m: z.number().min(0).max(1000),
  /** Model bazında USD / 1M belirteç. Listede olmayan model için yukarıdaki genel fiyat kullanılır. */
  model_prices: z.record(modelName, z.object({ input: z.number().min(0).max(1000), output: z.number().min(0).max(1000) })),
  cache_ttl_days: z.number().int().min(0).max(365),
  announcement: z.string().max(300),
  /** Duyuru değişince telefonlara bildirim olarak da gönderilsin mi? */
  announcement_push: z.boolean(),
  /** Duyuru metninin son değiştiği an (ISO). Sunucu yazar; bildirim yalnızca bundan sonraki 48 saatte gönderilir. */
  announcement_at: z.string().max(40),
  /** Özellik bazında plan ve limitler (bkz. src/lib/features.ts). Boş = varsayılanlar. */
  feature_config: z.record(
    z.string().max(40),
    z.object({
      tier: z.enum(["free", "premium"]),
      free: z.number().int().min(0).max(100000).nullable(),
      premium: z.number().int().min(0).max(100000).nullable(),
    }),
  ),
});

export type AppSettings = z.infer<typeof settingsSchema>;

export function defaultSettings(): AppSettings {
  return {
    ai_enabled: true,
    gemini_model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    gemini_photo_model: process.env.GEMINI_PHOTO_MODEL || "gemini-3.1-flash-lite",
    gemini_fallback_model: "gemini-3.1-flash-lite",
    gemini_thinking_level: "low",
    gemini_temperature: 0.2,
    default_daily_ai_limit: 20,
    premium_daily_ai_limit: 300,
    per_minute_limit: 6,
    // USD / 1M belirteç. Yönetim panelinden güncel fiyat listesine göre düzenlenir.
    price_input_per_m: 0.75,
    price_output_per_m: 3.75,
    // Google fiyat listesi (Aralık 2026). 3.8 Flash tanıtım fiyatı 31.12.2026'ya kadar; sonra 1.5 / 7.5.
    model_prices: {
      "gemini-3.8-flash": { input: 0.75, output: 3.75 },
      "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
    },
    cache_ttl_days: 30,
    announcement: "",
    announcement_push: true,
    announcement_at: "",
    feature_config: {},
  };
}

let cache: { at: number; value: AppSettings } | null = null;

export async function getSettings(force = false): Promise<AppSettings> {
  if (!force && cache && Date.now() - cache.at < 30_000) return cache.value;
  const merged: Record<string, unknown> = { ...defaultSettings() };
  const { data } = await adminClient().from("app_settings").select("key, value");
  for (const row of data ?? []) {
    if (!(row.key in merged)) continue;
    // Kayıtlı fiyat listesi varsayılanların üzerine eklenir (yeni modellerin fiyatı kaybolmaz).
    merged[row.key] = row.key === "model_prices" && row.value && typeof row.value === "object" ? { ...(merged.model_prices as object), ...row.value } : row.value;
  }
  const parsed = settingsSchema.safeParse(merged);
  const value = parsed.success ? parsed.data : defaultSettings();
  cache = { at: Date.now(), value };
  return value;
}

export async function saveSettings(patch: Partial<AppSettings>, userId: string): Promise<AppSettings> {
  const next = settingsSchema.parse({ ...(await getSettings(true)), ...patch });
  const rows = Object.entries(patch).map(([key, value]) => ({
    key,
    value: (next as Record<string, unknown>)[key] ?? value,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  }));
  if (rows.length) {
    const { error } = await adminClient().from("app_settings").upsert(rows);
    if (error) throw new Error(error.message);
  }
  cache = { at: Date.now(), value: next };
  return next;
}
