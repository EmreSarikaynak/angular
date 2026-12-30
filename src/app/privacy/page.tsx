"use client";
import Link from "next/link";
import { useApp } from "@/components/app-provider";
import { SAFETY_CONTACT } from "@/lib/consent";

const CONTROLLER = process.env.NEXT_PUBLIC_DATA_CONTROLLER || "";
const CONTACT = process.env.NEXT_PUBLIC_PRIVACY_CONTACT || "";

export default function PrivacyPage() {
  const { t } = useApp();
  const sections: [string, string[]][] = [
    [
      t("Hangi verileri işliyoruz?"),
      [
        t("Hesap bilgileri: e-posta adresi, ad ve soyad."),
        t("Onay kayıtları: yapay zekâ onayınızın ve kullanım koşulları kabulünüzün tarihi ve metin sürümü."),
        t("Topluluk güvenliği kayıtları: engellediğiniz kişiler, gönderdiğiniz şikayetler ve şikayet edilen metnin kopyası."),
        t("Profil bilgileri: doğum tarihi, cinsiyet, boy, kilo, hedefler, alerjiler ve beslenme tercihleri."),
        t("Sağlık ve yaşam kayıtları: öğünler, içecekler, su, aktiviteler, adım, vücut ölçümleri, uyku, ruh hali ve notlar."),
        t("Yemek fotoğrafları (saklamayı açık bıraktıysanız)."),
        t("Mobil uygulamada, izin verirseniz telefonunuzun sağlık deposundan (Apple Sağlık veya Health Connect; saatinizin verileri dahil) adım, mesafe, aktif kalori, egzersiz, uyku, antrenman ve kilo bilgileri yalnızca okunur. Uygulama sağlık deposuna veri yazmaz. Bu veriler reklam veya pazarlama için kullanılmaz ve satılmaz. Yalnızca yapay zekâ onayı verdiyseniz, asistan ve haftalık mektup özetlerinin içinde Google Gemini'ye iletilir; yalnızca siz paylaşırsanız seçtiğiniz diyetisyen veya bağlantı sahibi görebilir. İzni istediğiniz zaman sistem ayarlarından kapatabilirsiniz."),
      ],
    ],
    [
      t("Verileri neden işliyoruz?"),
      [t("Yalnızca uygulamanın işlevlerini sunmak için: hedef hesaplama, kayıt tutma, raporlama ve kişisel asistan yanıtları."), t("Sağlık verileri özel nitelikli kişisel veridir ve yalnızca açık rızanızla işlenir. Yapay zekâ onayınızı Profil › Verileriniz ve gizlilik bölümünden, diğer işlemlere ilişkin rızanızı hesabınızı silerek geri alabilirsiniz.")],
    ],
    [
      t("Yapay zekâ ile paylaşım (Google Gemini)"),
      [
        t("Yapay zekâ özellikleri üçüncü taraf bir hizmet olan Google Gemini API'sini kullanır. İlk kullanımdan önce ayrıca açık onayınız istenir; onay vermeden hiçbir veri gönderilmez ve yapay zekâ dışındaki özellikler onaysız kullanılabilir."),
        t("Fotoğraf ve metin analizinde gönderdiğiniz yemek, etiket, menü, buzdolabı ya da sağlık halkası görüntüsü, yazdığınız metin ve ipucu iletilir."),
        t("Asistan ve haftalık mektupta adınız, yaşınız, cinsiyetiniz, boyunuz, başlangıç, güncel ve hedef kilonuz, hedefiniz, hareket düzeyiniz, günlük hedefleriniz, alerji ve beslenme tercihleriniz, Ramazan modu ve saatleri; son 14 günün beslenme, alkol, su, aktivite, adım, uyku, ruh hali, enerji ve stres özetleri; son 30 günde en çok yediğiniz yiyecekler; son kilo, vücut kitle indeksi, bel ve yağ oranı ölçümleriniz iletilir. Asistana ayrıca bugünkü öğünleriniz, mesajınız ve son sohbet mesajları iletilir."),
        t("Tarif, menü, dolap ve öğün planı önerilerinde hedefleriniz veya kalan kalori ve proteininiz, alerji ve beslenme tercihleriniz, Ramazan saatleriniz, dolap envanteriniz ve yazdığınız not iletilir."),
        t("Telefonunuzun sağlık deposundan okunan adım, uyku, egzersiz ve kilo verileri bu özetlerin içinde yer alabilir."),
        t("Bu veriler yalnızca besin tahmini, kişisel yanıt, öneri ve özet üretmek için iletilir. Soyadınız, e-postanız, doğum tarihiniz, günlük notlarınız ve döngü kayıtlarınız iletilmez."),
        t("Onayınızı istediğiniz zaman Profil › Verileriniz ve gizlilik bölümünden geri alabilirsiniz; geri aldıktan sonra Google Gemini'ye yeni veri gönderilmez."),
        t("Yapay zekâ anahtarı yalnızca sunucuda tutulur; tarayıcıya gönderilmez."),
        t("Mobil uygulama bildirimleri Google Firebase Cloud Messaging ve Apple Bildirim Servisi üzerinden iletilir; bildirim metni ve cihaz belirteciniz bu hizmetlerden geçer. Bildirimleri Profil bölümünden kapatabilirsiniz."),
        t("Sesle girişte ses kaydı tarayıcınızın konuşma tanıma servisinde işlenir; bize yalnızca ortaya çıkan metin ulaşır."),
      ],
    ],
    [
      t("Saklama ve güvenlik"),
      [
        t("Veriler Supabase (PostgreSQL) üzerinde saklanır. Satır düzeyinde güvenlik kuralları nedeniyle her kullanıcı yalnızca kendi kayıtlarına erişebilir."),
        t("Fotoğraflar herkese kapalı bir depolama alanında, yalnızca size ait klasörde tutulur."),
        t("Yöneticiler kişisel sağlık kayıtlarınızı yönetim panelinden göremez; yalnızca hesap ve kullanım sayaçları görüntülenir. Bir kullanıcı içeriğinizi şikayet ederse yalnızca şikayet edilen metin (ör. başlık, görünen ad veya not) incelenir."),
        t("Çevrimdışı kullanım için son görüntülenen veriler cihazınızda saklanır ve çıkış yaptığınızda silinir."),
        t("Diyetisyen/koç paylaşımı yalnızca sizin oluşturduğunuz süreli bağlantıyla ve seçtiğiniz bölümlerle yapılır; bağlantıyı dilediğiniz an iptal edebilirsiniz."),
        t("Bir diyetisyene kodla bağlanırsanız, o diyetisyen izin verdiğiniz bölümleri siz paylaşımı bitirene kadar görebilir; bitirdiğinizde erişimi kesilir ve hakkınızdaki notları silinir."),
      ],
    ],
    [
      t("Abonelik ve ödemeler"),
      [
        t("Premium abonelik, Google Play ya da Apple App Store üzerinden satın alınır. Kart ve ödeme bilgileriniz yalnızca ilgili mağaza tarafından işlenir; bize ulaşmaz."),
        t("Abonelik durumunuzu doğrulamak için RevenueCat hizmetini veri işleyen olarak kullanırız. Bu hizmete hesap kimliğiniz (rastgele bir kimlik, e-posta değil), satın alma ve abonelik bilgileriniz iletilir; sağlık ve beslenme kayıtlarınız iletilmez."),
        t("Bizde yalnızca abonelik durumu, ürün adı ve dönem sonu tarihi saklanır. Aboneliğinizi mağaza hesap ayarlarınızdan istediğiniz zaman iptal edebilirsiniz."),
      ],
    ],
    [
      t("Haklarınız (KVKK md. 11 ve GDPR)"),
      [
        t("Verilerinize erişme ve bir kopyasını alma: Profil › Verilerimi indir."),
        t("Düzeltme: tüm kayıtlarınızı ve profilinizi uygulama içinden düzenleyebilirsiniz."),
        t("Silme: Profil › Fotoğraflarımı sil veya Hesabımı sil ile verileriniz kalıcı olarak silinir."),
        t("Başvuru ve sorular için: {email}", { email: SAFETY_CONTACT }),
        t("İtiraz ve şikâyet: veri sorumlusuna başvurabilir, Kişisel Verileri Koruma Kurulu'na şikâyette bulunabilirsiniz."),
      ],
    ],
    [t("Tıbbi sorumluluk reddi"), [t("Bu uygulama bilgilendirme amaçlıdır; tıbbi teşhis, tedavi veya profesyonel diyetisyen tavsiyesi yerine geçmez. Kalori ve besin değerleri tahminidir.")]],
  ];
  return (
    <main className="mx-auto max-w-2xl px-5 py-8">
      <Link href="/" className="text-sm font-medium text-primary">
        ← BKNY
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight">{t("Gizlilik ve KVKK aydınlatma metni")}</h1>
      {(CONTROLLER || CONTACT) && (
        <p className="mt-2 text-sm text-muted">
          {t("Veri sorumlusu")}: {CONTROLLER} {CONTACT && `· ${CONTACT}`}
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
    </main>
  );
}
