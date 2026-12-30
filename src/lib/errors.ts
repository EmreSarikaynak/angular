/** API hata kodlarını kullanıcıya gösterilecek Türkçe metne çevirir (çeviri t() ile yapılır). */
export function errorText(code: string, t: (s: string, v?: Record<string, string | number>) => string): string {
  switch (code) {
    case "offline":
      return t("İnternet bağlantısı yok. Yapay zekâ analizi için bağlantı gerekir; elle kayıt ekleyebilirsiniz.");
    case "unauthorized":
      return t("Oturumunuzun süresi doldu. Lütfen yeniden giriş yapın.");
    case "ai_consent_required":
    case "ai_consent_declined":
      return t("Yapay zekâ özellikleri için onay vermediniz; hiçbir veri gönderilmedi. Elle kayıt ekleyebilir ya da Profil › Verileriniz ve gizlilik bölümünden onay verebilirsiniz.");
    case "inappropriate_content":
      return t("Bu metin uygunsuz ifade içeriyor. Lütfen değiştirip tekrar deneyin.");
    case "terms_required":
      return t("Devam etmek için güncel kullanım koşullarını kabul etmelisiniz.");
    case "social_banned":
      return t("Hesabınız, topluluk kurallarının ihlali nedeniyle paylaşım özelliklerine kapatıldı. İtiraz için: info@secesta.com");
    case "too_many_reports":
      return t("Bugün çok fazla şikayet gönderdiniz. Lütfen yarın tekrar deneyin ya da info@secesta.com adresine yazın.");
    case "content_not_found":
      return t("Bu içerik artık görüntülenemiyor.");
    case "rate_limited":
      return t("Çok hızlı istek gönderdiniz. Bir dakika sonra tekrar deneyin.");
    case "daily_limit":
      return t("Günlük yapay zekâ sorgu limitinize ulaştınız. Yarın tekrar deneyin, elle kayıt ekleyin ya da Profil › Premium ile limitinizi artırın.");
    case "premium_required":
      return t("Bu özellik Premium üyelere özel. Profil › Premium bölümünden yükseltebilirsiniz.");
    case "feature_limit":
      return t("Bu özelliğin günlük kullanım limitine ulaştınız. Yarın tekrar deneyin ya da Profil › Premium ile limitinizi artırın.");
    case "blocked":
      return t("Hesabınız için yapay zekâ özellikleri kapatılmış.");
    case "ai_disabled":
    case "ai_not_configured":
    case "ai_unavailable":
    case "server_not_configured":
      return t("Yapay zekâ servisi şu anda kullanılamıyor. Elle kayıt ekleyebilirsiniz.");
    case "timeout":
    case "ai_timeout":
      return t("Analiz zaman aşımına uğradı. Lütfen tekrar deneyin.");
    case "ai_busy":
      return t("Yapay zekâ servisi şu anda yoğun. Biraz sonra tekrar deneyin ya da elle kayıt ekleyin.");
    case "ai_blocked":
      return t("Bu içerik analiz edilemedi. Farklı bir fotoğraf veya ifade deneyin.");
    case "invalid_ai_response":
      return t("Analiz sonucu okunamadı. Lütfen tekrar deneyin.");
    case "not_found":
      return t("Bu barkod için ürün bulunamadı. Besin etiketinin fotoğrafını çekmeyi deneyin.");
    case "no_nutrition":
      return t("Ürün bulundu ancak besin değerleri kayıtlı değil. Besin etiketinin fotoğrafını çekmeyi deneyin.");
    case "bad_barcode":
      return t("Geçersiz barkod numarası.");
    case "image_decode_failed":
      return t("Fotoğraf okunamadı. Farklı bir görsel deneyin.");
    default:
      return t("Bir hata oluştu. Lütfen tekrar deneyin.");
  }
}

/** Paylaşılan içerik uçlarının (meydan okuma, diyetisyen, paylaşım) ortak hataları; başka kodda null döner. */
export function contentErrorText(code: string, t: (s: string, v?: Record<string, string | number>) => string): string | null {
  return ["inappropriate_content", "terms_required", "social_banned", "too_many_reports", "content_not_found"].includes(code) ? errorText(code, t) : null;
}
