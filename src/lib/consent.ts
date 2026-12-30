/**
 * Onay metinlerinin sürümleri. İstemci ve sunucu aynı değeri kullanır.
 *
 * Yapay zekâya gönderilen veri türleri, alıcı ya da amaç değişirse AI_CONSENT_VERSION artırılmalıdır:
 * eski sürüme verilen onay geçersiz sayılır ve kullanıcıya yeniden sorulur.
 */
export const AI_CONSENT_VERSION = "2026-12-30";

/** Kullanım koşulları esaslı biçimde değişince artırılır; kullanıcıdan yeniden kabul istenir. */
export const TERMS_VERSION = "2026-12-30";

/** Koşullar, şikâyet ve moderasyon için iletişim adresi. */
export const SAFETY_CONTACT = "info@secesta.com";
