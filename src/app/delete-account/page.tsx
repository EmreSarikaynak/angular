"use client";
import Link from "next/link";
import { useApp } from "@/components/app-provider";

const CONTROLLER = process.env.NEXT_PUBLIC_DATA_CONTROLLER || "";
const CONTACT = process.env.NEXT_PUBLIC_PRIVACY_CONTACT || "";

/** Mağazaların istediği, giriş gerektirmeyen "hesap ve veri silme" sayfası. */
export default function DeleteAccountPage() {
  const { t } = useApp();
  const sections: [string, string[]][] = [
    [
      t("Hesabını nasıl silersin?"),
      [
        t("BKNY uygulamasını aç ya da bkny.com.tr adresinden hesabına giriş yap."),
        t("Profil sekmesine git ve sayfanın altındaki \"Hesabımı sil\" düğmesine dokun."),
        t("Onay kutusuna istenen kelimeyi yazıp silmeyi onayla. Hesabın hemen ve kalıcı olarak silinir; bu işlem geri alınamaz."),
      ],
    ],
    [
      t("Silinen veriler"),
      [
        t("Hesap bilgilerin: e-posta adresin ve profilin (ad, doğum tarihi, boy, kilo, hedefler, tercihler)."),
        t("Tüm kayıtların: öğünler, su ve içecekler, takviyeler, aktivite, uyku, ruh hali, ölçümler, oruç, dolap envanteri, öğün planları ve tarifler."),
        t("Yemek fotoğrafların, asistan sohbet geçmişin, diyetisyen bağlantıların, meydan okuma katılımların ve bildirim cihaz kayıtların."),
        t("Uygulamadaki abonelik kaydın."),
        t("Yapay zekâ onayın, kullanım koşulları kabulün, engellediğin kişiler ve hakkındaki şikayet kayıtları."),
      ],
    ],
    [
      t("Saklanan veriler"),
      [
        t("Kimliğinle ilişkisi kesilmiş kullanım sayaçları ve hata kayıtları (kim olduğun bilgisi olmadan) hizmetin güvenliği ve maliyet takibi için saklanabilir."),
        t("Yapay zekâ analiz sonuçlarının önbelleği kullanıcı kimliği içermez ve en fazla önbellek süresi boyunca tutulur."),
        t("Başka bir kullanıcının içeriği hakkında yaptığın şikayet, kimliğinle ilişkisi kesilerek ve açıklaman silinerek saklanabilir."),
        t("Satın alma kayıtların Google Play ya da Apple tarafından kendi politikalarına göre saklanır."),
      ],
    ],
    [
      t("Yalnızca bazı verileri silmek"),
      [
        t("Hesabını silmeden yalnızca fotoğraflarını silebilirsin: Profil › Fotoğraflarımı sil."),
        t("Tek tek kayıtları (öğün, su, ölçüm vb.) ilgili ekrandan dilediğin zaman silebilirsin."),
      ],
    ],
    [
      t("Abonelik"),
      [t("Hesabı silmek aktif bir BKNY Premium aboneliğini iptal etmez. Aboneliği Google Play ya da Apple hesap ayarlarından ayrıca iptal etmelisin.")],
    ],
    [
      t("Uygulamaya erişemiyorsan"),
      [t("Hesabına giriş yapamıyorsan, kayıtlı e-posta adresinden veri sorumlusuna yazarak hesabının ve verilerinin silinmesini isteyebilirsin. Talebin en geç 30 gün içinde yerine getirilir.")],
    ],
  ];
  return (
    <main className="mx-auto max-w-2xl px-5 py-8">
      <Link href="/" className="text-sm font-medium text-primary">
        ← BKNY
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight">{t("BKNY hesabını ve verilerini silme")}</h1>
      {(CONTROLLER || CONTACT) && (
        <p className="mt-2 text-sm text-muted">
          {CONTROLLER} {CONTACT && `· ${CONTACT}`}
        </p>
      )}
      <div className="mt-6 space-y-6">
        {sections.map(([title, items]) => (
          <section key={title}>
            <h2 className="font-semibold">{title}</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted">
              {items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="mt-8 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <Link href="/login" className="underline">
          {t("Giriş yap")}
        </Link>
        <Link href="/privacy" className="underline">
          {t("Gizlilik ve KVKK aydınlatma metni")}
        </Link>
      </p>
    </main>
  );
}
