"use client";
import { use, useCallback, useEffect, useState } from "react";
import { ContentActions } from "@/components/content-actions";
import { Logo } from "@/components/logo";
import { SharedReportView, type Shared } from "@/components/shared-report";
import { ApiError } from "@/lib/api";
import { formatShort } from "@/lib/dates";
import { translate } from "@/lib/i18n";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import type { Lang } from "@/lib/types";

/** Oturumsuz görüntüleyenin kendi cihazında gizlediği kişiler (geri çevrilemez işaretler). */
const HIDDEN = "bkny:hidden-share-owners";
function hiddenOwners(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(HIDDEN) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Oturum varsa belirteci ekler (engel denetimi için); paylaşım sayfası oturumsuz da çalışır. */
async function authHeader(): Promise<Record<string, string>> {
  if (!supabaseConfigured) return {};
  const { data } = await supabase().auth.getSession().catch(() => ({ data: { session: null } }));
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

type View = Shared & { owner_ref: string; own: boolean; signed_in: boolean };

/** Diyetisyen / koç için salt okunur rapor. Oturum gerektirmez; erişim bağlantıdaki gizli belirteçle sağlanır. */
export default function SharedReportPage({ params }: PageProps<"/share/[token]">) {
  const { token } = use(params);
  const [data, setData] = useState<View | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "gone" | "hidden">("loading");

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/share/${token}`, { cache: "no-store", headers: await authHeader() });
      if (!r.ok) return setState("gone");
      const view = (await r.json()) as View;
      setData(view);
      setState(!view.signed_in && hiddenOwners().includes(view.owner_ref) ? "hidden" : "ok");
    } catch {
      setState("gone");
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const send = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/moderation", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) throw new ApiError(String(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? "server_error"), res?.status ?? 0);
  };
  const setHidden = (ref: string, hide: boolean) => {
    const rest = hiddenOwners().filter((x) => x !== ref);
    try {
      localStorage.setItem(HIDDEN, JSON.stringify(hide ? [...rest, ref].slice(-200) : rest));
    } catch {
      /* depolama kapalı: yalnızca bu görünümde gizlenir */
    }
    setState(hide ? "hidden" : "ok");
  };

  const lang: Lang = data?.language ?? "tr";
  const t = (s: string, v?: Record<string, string | number>) => translate(lang, s, v);

  if (state === "loading") return <div className="grid min-h-dvh place-items-center"><div className="h-8 w-8 animate-spin rounded-full border-[3px] border-primary border-t-transparent" /></div>;
  if (state === "gone" || !data) {
    return (
      <main className="mx-auto grid min-h-dvh max-w-md place-items-center p-6 text-center">
        <div>
          <Logo size={56} className="mx-auto mb-4" />
          <h1 className="text-lg font-bold">Bağlantı geçersiz · Link not valid</h1>
          <p className="mt-2 text-sm text-muted">Bu paylaşım bağlantısının süresi dolmuş ya da sahibi tarafından iptal edilmiş. · This shared link has expired or was revoked by its owner.</p>
        </div>
      </main>
    );
  }

  if (state === "hidden") {
    return (
      <main className="mx-auto grid min-h-dvh max-w-md place-items-center p-6 text-center">
        <div>
          <Logo size={56} className="mx-auto mb-4" />
          <h1 className="text-lg font-bold">{t("Bu kişiyi engellediniz")}</h1>
          <p className="mt-2 text-sm text-muted">{t("Paylaştığı raporlar bu cihazda gösterilmiyor.")}</p>
          <button type="button" onClick={() => setHidden(data.owner_ref, false)} className="mt-4 text-sm font-medium text-primary underline">
            {t("Engeli kaldır")}
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <header className="flex items-center gap-3">
        <Logo size={44} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold tracking-tight">{t("{name} · paylaşılan rapor", { name: data.first_name ?? "BKNY" })}</h1>
          <p className="truncate text-sm text-muted">
            {formatShort(data.from, lang)} – {formatShort(data.to, lang)} · {t("Salt okunur")} · {t("Bitiş")}: {data.expires_at ? new Date(data.expires_at).toLocaleDateString(lang === "en" ? "en-GB" : "tr-TR") : ""}
          </p>
        </div>
        {!data.own && (
          <ContentActions
            type="shared_report"
            id={token}
            name={data.first_name ?? "BKNY"}
            blockEffect={t("Paylaştığı raporlar size gösterilmez.")}
            t={t}
            send={send}
            onBlock={data.signed_in ? undefined : () => setHidden(data.owner_ref, true)}
            onDone={(blocked) => blocked && data.signed_in && setState("gone")}
          />
        )}
      </header>

      <SharedReportView data={data} lang={lang} />
      <p className="pb-6 text-center text-xs text-muted">{t("Bu rapor kullanıcının kendi kayıtlarına ve tahminlere dayanır. Kullanıcı bu bağlantıyı dilediği zaman iptal edebilir.")} · BKNY</p>
    </main>
  );
}
