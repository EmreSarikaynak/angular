import "server-only";
import { createHash } from "node:crypto";
import { adminClient, authenticate, json, type AuthContext } from "../supabase/server";
import { getSettings, type AppSettings } from "../settings";
import { geminiConfigured } from "./gemini";
import { isPremium } from "../billing/entitlement";
import { activeAiConsent } from "../consent-server";
import { checkFeature, featureForKind, resolveFeature } from "../features";

export interface Quota {
  limit: number;
  used: number;
  remaining: number;
}

export type GuardResult =
  | { ok: true; auth: AuthContext; settings: AppSettings; quota: Quota }
  | { ok: false; response: Response };

/**
 * Her yapay zekâ isteğinden önce çalışır:
 * kimlik doğrulama → açık onay → engel kontrolü → dakikalık hız limiti → günlük kullanım limiti.
 * Geçerli onay yoksa (hiç verilmemiş, geri alınmış, eski sürüm ya da doğrulanamıyor) Gemini'ye hiçbir şey gönderilmez.
 * Sayaçlar veritabanındaki ai_usage tablosundan okunduğu için sunucusuz ortamda da tutarlıdır.
 */
export async function guardAi(req: Request, kind: string): Promise<GuardResult> {
  const auth = await authenticate(req);
  if (!auth) return { ok: false, response: json({ error: "unauthorized" }, 401) };

  const settings = await getSettings();
  if (!settings.ai_enabled) return { ok: false, response: json({ error: "ai_disabled" }, 503) };
  if (!geminiConfigured()) return { ok: false, response: json({ error: "ai_not_configured" }, 503) };

  if (!(await activeAiConsent(auth.user.id))) return { ok: false, response: json({ error: "ai_consent_required" }, 403) };

  const db = adminClient();
  const { data: lim } = await db.from("user_limits").select("daily_ai_limit, blocked").eq("user_id", auth.user.id).maybeSingle();
  if (lim?.blocked) return { ok: false, response: json({ error: "blocked" }, 403) };

  const now = Date.now();
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);

  const [minute, day] = await Promise.all([
    db
      .from("ai_usage")
      .select("id", { count: "exact", head: true })
      .eq("user_id", auth.user.id)
      .gte("created_at", new Date(now - 60_000).toISOString()),
    db
      .from("ai_usage")
      .select("id", { count: "exact", head: true })
      .eq("user_id", auth.user.id)
      .eq("status", "ok")
      .eq("cached", false)
      .gte("created_at", dayStart.toISOString()),
  ]);

  const premium = await isPremium(auth.user.id, auth.user.email);
  const limit = lim?.daily_ai_limit ?? (premium ? settings.premium_daily_ai_limit : settings.default_daily_ai_limit);
  const used = day.count ?? 0;

  if ((minute.count ?? 0) >= settings.per_minute_limit) {
    await recordUsage({ userId: auth.user.id, kind, status: "rate_limited" });
    return { ok: false, response: json({ error: "rate_limited" }, 429, { "Retry-After": "60" }) };
  }
  if (used >= limit) {
    return { ok: false, response: json({ error: "daily_limit", limit, used, premium }, 429) };
  }

  // Özellik bazında plan ve limit (yönetim panelinden düzenlenir).
  const def = featureForKind(kind);
  if (def) {
    const cfg = resolveFeature(def, settings.feature_config);
    const plan = premium ? cfg.premium : cfg.free;
    let usedKind = 0;
    if (cfg.tier === "free" && plan != null) {
      const k = await db
        .from("ai_usage")
        .select("id", { count: "exact", head: true })
        .eq("user_id", auth.user.id)
        .in("kind", def.kinds)
        .eq("status", "ok")
        .eq("cached", false)
        .gte("created_at", dayStart.toISOString());
      usedKind = k.count ?? 0;
    }
    const v = checkFeature(cfg, premium, usedKind);
    if (!v.ok) return { ok: false, response: json({ error: v.reason, feature: def.key, limit: v.limit, used: usedKind, premium }, v.reason === "premium_required" ? 403 : 429) };
  }
  return { ok: true, auth, settings, quota: { limit, used, remaining: Math.max(0, limit - used) } };
}

export interface UsageRecord {
  userId: string | null;
  kind: string;
  /** Birden çok model denendiyse "ilk>ikinci" biçiminde. */
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cached?: boolean;
  status?: "ok" | "error" | "rate_limited";
  latencyMs?: number;
  settings?: AppSettings;
  /** Verilirse maliyet bununla kaydedilir (ör. birden çok modelin toplamı). */
  costUsd?: number;
}

/** Örtük önbellekten gelen girdi belirteçleri normal girdi fiyatının bu oranıyla ücretlenir. */
export const CACHED_INPUT_FACTOR = 0.1;

type PriceSettings = Pick<AppSettings, "price_input_per_m" | "price_output_per_m"> & Partial<Pick<AppSettings, "model_prices" | "gemini_model">>;

/**
 * USD cinsinden tahmini maliyet. Ana modelin fiyatı panelde düzenlenen genel fiyattır; diğer modeller
 * (fotoğraf/yedek) için model fiyat listesi, listede yoksa yine genel fiyat kullanılır.
 */
export function estimateCost(inputTokens: number, outputTokens: number, s: PriceSettings, model?: string, cachedTokens = 0): number {
  const listed = model && model !== s.gemini_model ? s.model_prices?.[model] : undefined;
  const p = listed ?? { input: s.price_input_per_m, output: s.price_output_per_m };
  const cached = Math.min(Math.max(0, cachedTokens), inputTokens);
  return ((inputTokens - cached) * p.input + cached * p.input * CACHED_INPUT_FACTOR + outputTokens * p.output) / 1_000_000;
}

/** Bir isteğin tüm model çağrıları için yalnızca teknik ölçüm verisi (görsel, metin, anahtar içermez). */
export interface CallUsage {
  model: string;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export function summarizeCalls(calls: CallUsage[], s: PriceSettings) {
  return {
    model: [...new Set(calls.map((c) => c.model))].join(">") || undefined,
    inputTokens: calls.reduce((a, c) => a + c.inputTokens, 0),
    outputTokens: calls.reduce((a, c) => a + c.outputTokens, 0),
    latencyMs: calls.reduce((a, c) => a + c.latencyMs, 0),
    costUsd: calls.reduce((a, c) => a + estimateCost(c.inputTokens, c.outputTokens, s, c.model, c.cachedTokens), 0),
  };
}

export async function recordUsage(u: UsageRecord) {
  const cost = u.cached ? 0 : (u.costUsd ?? (u.settings ? estimateCost(u.inputTokens ?? 0, u.outputTokens ?? 0, u.settings, u.model) : 0));
  await adminClient()
    .from("ai_usage")
    .insert({
      user_id: u.userId,
      kind: u.kind,
      model: u.model ? u.model.slice(0, 160) : null,
      input_tokens: u.cached ? 0 : (u.inputTokens ?? 0),
      output_tokens: u.cached ? 0 : (u.outputTokens ?? 0),
      cost_usd: cost,
      cached: !!u.cached,
      status: u.status ?? "ok",
      latency_ms: u.latencyMs ?? null,
    });
}

/**
 * Önbellek anahtarı: istek içeriğinin özeti. Ham kişisel veri saklanmaz, yalnızca SHA-256 özeti.
 * Kullanıcıya özel girdilerde (fotoğraf) kullanıcı kimliği de özete katılır; böylece sonuç yalnızca aynı kullanıcıya döner.
 */
export function cacheKey(parts: (string | undefined)[]): string {
  const h = createHash("sha256");
  for (const p of parts) h.update(p ?? "").update("\u0000");
  return h.digest("hex");
}

/** İşlenmekte olan isteği işaretleyen geçici önbellek kaydı. */
const PENDING = "__pending";
/** Bu süreden eski işaret, yarıda kalmış (ör. işlev sonlandırılmış) sayılır. */
export const PENDING_STALE_MS = 65_000;

export function isPending(response: unknown): boolean {
  return !!response && typeof response === "object" && PENDING in (response as object);
}

export async function cacheGet(key: string, ttlDays: number): Promise<unknown | null> {
  if (ttlDays <= 0) return null;
  const db = adminClient();
  const { data } = await db.from("ai_cache").select("response, created_at, hits").eq("key", key).maybeSingle();
  if (!data || isPending(data.response)) return null;
  if (Date.now() - new Date(data.created_at).getTime() > ttlDays * 86_400_000) {
    await db.from("ai_cache").delete().eq("key", key);
    return null;
  }
  await db.from("ai_cache").update({ hits: (data.hits ?? 0) + 1 }).eq("key", key);
  return data.response;
}

export async function cacheSet(key: string, kind: string, model: string, response: unknown) {
  await adminClient().from("ai_cache").upsert({ key, kind, model, response, hits: 0, created_at: new Date().toISOString() });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Claim = { hit: unknown } | { claimed: boolean };

/**
 * Çift tıklama, yeniden gönderim ya da eşzamanlı istek için: önce hazır sonuç aranır; aynı istek şu anda
 * işleniyorsa (başka bir sunucu örneğinde bile) bitmesi beklenir ve sonucu yeniden kullanılır. Hiçbiri yoksa
 * istek "işleniyor" olarak işaretlenir (birincil anahtar sayesinde yalnızca biri kazanır).
 * `claimed: false` dönerse işaret konamamıştır; çağıran yine de devam eder (en kötü durumda çift çağrı).
 */
export async function claimOrWait(key: string, kind: string, model: string, ttlDays: number, waitMs = 45_000): Promise<Claim> {
  if (ttlDays <= 0) return { claimed: false };
  const db = adminClient();
  const until = Date.now() + waitMs;
  for (let i = 0; Date.now() < until; i++) {
    const { data } = await db.from("ai_cache").select("response, created_at, hits").eq("key", key).maybeSingle();
    if (data) {
      const age = Date.now() - new Date(data.created_at).getTime();
      if (!isPending(data.response)) {
        if (age <= ttlDays * 86_400_000) {
          await db.from("ai_cache").update({ hits: (data.hits ?? 0) + 1 }).eq("key", key);
          return { hit: data.response };
        }
      } else if (age < PENDING_STALE_MS) {
        await sleep(Math.min(1500, 400 + i * 150));
        continue;
      }
      await db.from("ai_cache").delete().eq("key", key); // süresi dolmuş sonuç ya da yarıda kalmış işaret
    }
    const { error } = await db.from("ai_cache").insert({ key, kind, model, response: { [PENDING]: true }, hits: 0, created_at: new Date().toISOString() });
    if (!error) return { claimed: true };
    if (error.code !== "23505") return { claimed: false }; // tekil anahtar çakışması dışında: beklemeden devam
  }
  return { claimed: false };
}

/** Başarısız istekte "işleniyor" işaretini kaldırır (gerçek sonuçlara dokunmaz). */
export async function releaseClaim(key: string) {
  await adminClient().from("ai_cache").delete().eq("key", key).not("response->" + PENDING, "is", null);
}
