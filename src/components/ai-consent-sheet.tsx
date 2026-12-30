"use client";
import { useCallback, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { Button, Sheet } from "./ui";
import { api } from "@/lib/api";
import { AI_CONSENT_VERSION } from "@/lib/consent";
import type { Vars } from "@/lib/i18n";
import type { Lang } from "@/lib/types";

/**
 * Yapay zekâ açık onay ekranı. İlk yapay zekâ kullanımından önce açılır; onay sunucuya tarih ve metin sürümüyle
 * yazılmadan hiçbir veri gönderilmez. Metin değişirse AI_CONSENT_VERSION artırılmalıdır (src/lib/consent.ts).
 */
export function AiConsentSheet({ open, t, lang, onClose }: { open: boolean; t: (s: string, v?: Vars) => string; lang: Lang; onClose: (ok: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const decline = useCallback(() => {
    if (busy) return;
    setError(false);
    onClose(false);
  }, [busy, onClose]);

  async function accept() {
    setBusy(true);
    setError(false);
    try {
      await api("/api/consent", { body: { action: "ai-grant", version: AI_CONSENT_VERSION, lang } });
      onClose(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const list = (items: string[]) => (
    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );

  return (
    <Sheet
      open={open}
      onClose={decline}
      title={t("Yapay zekâ için onayınız gerekiyor")}
      footer={
        <div className="space-y-2">
          {error && (
            <p role="alert" className="text-sm text-danger">
              {t("Onayınız kaydedilemedi. Bağlantınızı kontrol edip tekrar deneyin.")}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" className="flex-1" disabled={busy} onClick={decline}>
              {t("Vazgeç")}
            </Button>
            <Button size="lg" className="flex-1" loading={busy} onClick={accept}>
              {t("Onaylıyorum")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
            <Sparkles size={22} />
          </span>
          <p>{t("BKNY'nin yapay zekâ özellikleri, aşağıdaki verileri üçüncü taraf bir hizmet olan Google Gemini'ye gönderir. Onay vermeden hiçbir veri gönderilmez.")}</p>
        </div>
        <section>
          <h3 className="font-semibold">{t("Gönderilen veriler")}</h3>
          {list([
            t("Fotoğraf ve yazı analizi: çektiğiniz veya seçtiğiniz yemek, etiket, menü, buzdolabı ve sağlık halkası görüntüleri; yazdığınız yemek metni ve ipuçları."),
            t("Asistan ve haftalık mektup: adınız, yaşınız, cinsiyetiniz, boyunuz, kilonuz ve hedefleriniz; alerji ve beslenme tercihleriniz; Ramazan modu ve saatleri; son 14 günün beslenme, su, alkol, hareket, adım, uyku, ruh hali, enerji ve stres özetleri; sık yediğiniz yiyecekler; kilo, bel ve yağ oranı ölçümleriniz. Asistanda ayrıca bugünkü öğünleriniz, mesajınız ve son sohbet mesajları."),
            t("Tarif, menü ve öğün planı önerileri: hedefleriniz veya kalan kalori ve proteininiz, alerji ve beslenme tercihleriniz, Ramazan saatleriniz, dolap envanteriniz ve yazdığınız not."),
            t("Telefonunuzun sağlık uygulamasını (ör. Apple Sağlık) bağladıysanız, oradan okunan adım, uyku, egzersiz ve kilo verileri de bu özetlerin içindedir."),
          ])}
        </section>
        <section>
          <h3 className="font-semibold">{t("Neden gönderiliyor?")}</h3>
          <p className="mt-1.5 text-muted">{t("Yalnızca besin değeri tahmini, kişisel yanıt, öneri ve özet üretmek için. Reklam için kullanılmaz.")}</p>
        </section>
        <section>
          <h3 className="font-semibold">{t("Gönderilmeyenler")}</h3>
          <p className="mt-1.5 text-muted">{t("Soyadınız, e-postanız, doğum tarihiniz, günlük notlarınız ve döngü kayıtlarınız.")}</p>
        </section>
        <p className="text-muted">
          {t("Onay vermezseniz yapay zekâ dışındaki tüm özellikleri kullanmaya devam edebilirsiniz. Onayınızı istediğiniz zaman Profil › Verileriniz ve gizlilik bölümünden geri alabilirsiniz.")}{" "}
          <Link href="/privacy" target="_blank" className="font-medium text-primary underline">
            {t("Gizlilik ve KVKK aydınlatma metni")}
          </Link>
        </p>
      </div>
    </Sheet>
  );
}
