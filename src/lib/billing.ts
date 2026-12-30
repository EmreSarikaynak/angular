"use client";
import { isNative } from "./native";

/** Premium abonelik: RevenueCat (Google Play Faturalandırma / Apple StoreKit) üzerinden yalnızca yerel uygulamada satılır. */
export const ENTITLEMENT = "premium";

export interface PlanOption {
  id: string;
  kind: "monthly" | "annual" | "other";
  title: string;
  price: string;
  /** Ücretsiz deneme ya da tanıtım fiyatı varsa mağazanın verdiği açıklama. */
  intro: string | null;
}

type Purchases = typeof import("@revenuecat/purchases-capacitor").Purchases;
let sdk: Purchases | null = null;
let configuredFor: string | null = null;

export const platform = () => (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.();

function apiKey(): string | undefined {
  return platform() === "ios" ? process.env.NEXT_PUBLIC_REVENUECAT_IOS_KEY : process.env.NEXT_PUBLIC_REVENUECAT_ANDROID_KEY;
}

/** Faturalama bağlantısı kurulamazsa süresiz beklemek yerine hangi adımda takıldığını söyleyerek hata verir. */
function withTimeout<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`timeout:${step}`)), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

/** Tanı bilgisi: uygulamanın hangi derlemede olduğu ve faturalamanın neden kullanılamadığı. */
export function billingDiagnostics(): string {
  const build = (process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || "?").slice(0, 7);
  return `build ${build} · native ${isNative() ? "evet" : "hayır"} · platform ${typeof window === "undefined" ? "?" : platform() ?? "?"} · anahtar ${apiKey() ? "var" : "yok"}`;
}

export function billingAvailable(): boolean {
  return isNative() && !!apiKey();
}

/** SDK'yı kullanıcı kimliğiyle (Supabase kullanıcı kimliği) başlatır; kimlik webhook'ta aboneliği eşleştirir. */
/**
 * ÖNEMLİ: Capacitor eklenti nesnesi (Purchases) bir Promise'in sonucu olarak doğrudan döndürülmemelidir; JS ona `.then`
 * çağırır, Capacitor bunu yerel bir metot çağrısı sanıp "Purchases.then() is not implemented" hatasıyla reddeder.
 * Bu yüzden nesne bir kutu içinde döner.
 */
export async function initBilling(userId: string, onStep?: (s: string) => void): Promise<{ p: Purchases } | null> {
  if (!billingAvailable()) return null;
  onStep?.("import");
  const { Purchases } = await withTimeout(import("@revenuecat/purchases-capacitor"), 15_000, "import");
  onStep?.("configure");
  if (!sdk) {
    // Yerel başlatma çağrısının yanıtı bazen köprüden dönmez; 5 sn beklenip devam edilir (asıl hata sonraki adımda görünür).
    let rejected: unknown = null;
    await Promise.race([
      Purchases.configure({ apiKey: apiKey()!, appUserID: userId }).catch((e: unknown) => {
        rejected = e;
      }),
      new Promise<void>((r) => setTimeout(r, 5_000)),
    ]);
    if (rejected) throw rejected;
    sdk = Purchases;
    configuredFor = userId;
  } else if (configuredFor !== userId) {
    await withTimeout(Purchases.logIn({ appUserID: userId }), 15_000, "login");
    configuredFor = userId;
  }
  return { p: sdk };
}

export async function loadPlans(userId: string, onStep?: (s: string) => void): Promise<PlanOption[]> {
  const box = await initBilling(userId, onStep);
  if (!box) throw new Error("billing_unavailable");
  const p = box.p;
  onStep?.("offerings");
  const offerings = await withTimeout(p.getOfferings(), 20_000, "offerings");
  if (!offerings.current) throw new Error("no_current_offering");
  const pkgs = offerings.current.availablePackages;
  if (!pkgs.length) throw new Error("no_packages");
  return pkgs.map((k) => {
    const intro = k.product.introPrice;
    return {
      id: k.identifier,
      kind: k.packageType === "MONTHLY" ? "monthly" : k.packageType === "ANNUAL" ? "annual" : "other",
      title: k.product.title.replace(/\s*\(.*\)\s*$/, ""),
      price: k.product.priceString,
      intro: intro ? (intro.price === 0 ? `${intro.periodNumberOfUnits} ${intro.periodUnit}` : intro.priceString) : null,
    };
  });
}

/**
 * Satın alma sonucu. "pending": ödeme mağazada onay bekliyor (ör. aile onayı) ya da sonuç zamanında doğrulanamadı;
 * bu durumda başarısız denmez, çünkü kullanıcıdan ücret alınmış olabilir.
 */
export type PurchaseResult = { status: "ok" | "pending" | "cancelled" } | { status: "failed"; reason: "network" | "not_allowed" | "already_owned" | "in_progress" | "store" | "unknown"; detail: string };

/** RevenueCat hata kodları (PURCHASES_ERROR_CODE); paket yalnızca yerel uygulamada yüklendiği için burada sayı olarak tutulur. */
const REASONS: Record<string, Extract<PurchaseResult, { status: "failed" }>["reason"]> = { "2": "store", "3": "not_allowed", "5": "store", "6": "already_owned", "7": "already_owned", "10": "network", "13": "already_owned", "15": "in_progress", "32": "network", "35": "network", "40": "already_owned" };

export function purchaseFailure(e: unknown): PurchaseResult {
  const err = (e ?? {}) as { code?: unknown; message?: unknown; userCancelled?: boolean | null };
  const code = String(err.code ?? "");
  if (err.userCancelled || code === "1") return { status: "cancelled" };
  if (code === "20") return { status: "pending" };
  const message = String(err.message ?? "unknown");
  // Mağaza penceresi açıldıktan sonra yanıt gelmediyse sonuç bilinmiyordur; başarısız sayılmaz.
  if (message === "timeout:purchase") return { status: "pending" };
  return { status: "failed", reason: message.startsWith("timeout:") ? "network" : (REASONS[code] ?? "unknown"), detail: [code, message].filter(Boolean).join(" · ") };
}

export async function buy(userId: string, planId: string): Promise<PurchaseResult> {
  try {
    const box = await initBilling(userId);
    if (!box) return { status: "failed", reason: "store", detail: "billing_unavailable" };
    const offerings = await withTimeout(box.p.getOfferings(), 20_000, "offerings");
    const pkg = offerings.current?.availablePackages.find((k) => k.identifier === planId);
    if (!pkg) return { status: "failed", reason: "store", detail: "package_not_found" };
    // Süre uzun tutulur: kullanıcı mağaza penceresinde parola girebilir ya da ödeme yöntemi ekleyebilir.
    const { customerInfo } = await withTimeout(box.p.purchasePackage({ aPackage: pkg }), 300_000, "purchase");
    // Ödeme tamamlandı ama hak henüz görünmüyorsa kullanıcıya "başarısız" denip ikinci kez ödeme yaptırılmaz.
    return { status: customerInfo.entitlements.active[ENTITLEMENT] ? "ok" : "pending" };
  } catch (e) {
    return purchaseFailure(e);
  }
}

export async function restore(userId: string): Promise<boolean> {
  const box = await initBilling(userId);
  if (!box) throw new Error("billing_unavailable");
  const { customerInfo } = await withTimeout(box.p.restorePurchases(), 60_000, "restore");
  return !!customerInfo.entitlements.active[ENTITLEMENT];
}

/** Aboneliği yönetme sayfası (mağazanın kendi ekranı). */
export function manageUrl(): string {
  return platform() === "ios" ? "https://apps.apple.com/account/subscriptions" : "https://play.google.com/store/account/subscriptions";
}
