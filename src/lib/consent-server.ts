import "server-only";
import type { User } from "@supabase/supabase-js";
import { AI_CONSENT_VERSION, TERMS_VERSION } from "./consent";
import { adminClient } from "./supabase/server";

/**
 * Geçerli (geri alınmamış ve güncel sürüme ait) yapay zekâ onayı. Okuma hatası dahil her belirsizlikte
 * null döner: onay doğrulanamıyorsa hiçbir veri Google Gemini'ye gönderilmez.
 */
export async function activeAiConsent(userId: string): Promise<{ granted_at: string } | null> {
  const { data, error } = await adminClient().from("ai_consents").select("version, created_at").eq("user_id", userId).is("revoked_at", null).maybeSingle();
  if (error || !data || data.version !== AI_CONSENT_VERSION) return null;
  return { granted_at: data.created_at };
}

export async function revokeAiConsent(userId: string) {
  const { error } = await adminClient().from("ai_consents").update({ revoked_at: new Date().toISOString() }).eq("user_id", userId).is("revoked_at", null);
  if (error) throw new Error(error.message);
}

export async function grantAiConsent(userId: string, language: "tr" | "en") {
  if (await activeAiConsent(userId)) return;
  await revokeAiConsent(userId); // eski sürüme verilmiş onay kapanır, geçmişte kalır
  const { error } = await adminClient().from("ai_consents").insert({ user_id: userId, version: AI_CONSENT_VERSION, language });
  // 23505: aynı anda gelen ikinci istek; onay zaten kaydedildi.
  if (error && error.code !== "23505") throw new Error(error.message);
}

export async function acceptTerms(userId: string) {
  const { error } = await adminClient().from("terms_acceptances").upsert({ user_id: userId, version: TERMS_VERSION }, { onConflict: "user_id,version", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

/**
 * Güncel kullanım koşulları kabul edilmiş mi? Kayıt formundaki kabul, hesap bilgisinde (user_metadata) gelir;
 * e-posta doğrulaması beklenirken oturum olmadığı için ilk girişte tabloya buradan yazılır.
 */
export async function termsAccepted(user: User): Promise<boolean> {
  const { data, error } = await adminClient().from("terms_acceptances").select("id").eq("user_id", user.id).eq("version", TERMS_VERSION).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return true;
  if (user.user_metadata?.terms_version !== TERMS_VERSION) return false;
  await acceptTerms(user.id);
  return true;
}
