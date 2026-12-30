"use client";
import { useState } from "react";
import { Flag } from "lucide-react";
import { useApp } from "./app-provider";
import { Button, Card, Empty, Skeleton } from "./ui";
import type { ContentType } from "./content-actions";

interface Report {
  id: string;
  content_type: ContentType;
  snapshot: string;
  reason: "offensive" | "harassment" | "spam" | "impersonation" | "other";
  details: string | null;
  status: "open" | "removed" | "banned" | "dismissed";
  resolved_at: string | null;
  created_at: string;
  reported_user_id: string;
  reporter: string | null;
  reported: string | null;
  reported_banned: boolean;
}
export interface ReportsData {
  reports: Report[];
}

/** Kullanım koşullarındaki 24 saatlik süre aşılmış mı? */
export const isOverdue = (r: { status: string; created_at: string }) => r.status === "open" && Date.now() - new Date(r.created_at).getTime() > 86_400_000;

/** Yönetim paneli › Şikayetler: içeriği kaldırma, kullanıcıyı paylaşımdan çıkarma ya da reddetme. */
export function AdminReports({ data, onResolve, onUnban }: { data: ReportsData | null; onResolve: (id: string, decision: "remove" | "ban" | "dismiss") => Promise<void>; onUnban: (userId: string) => Promise<void> }) {
  const { t, lang } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  if (!data) return <Skeleton className="h-40" />;
  if (!data.reports.length) {
    return (
      <Card>
        <Empty icon={<Flag size={22} />} title={t("Şikayet yok")} text={t("Kullanıcıların bildirdiği içerikler burada listelenir.")} />
      </Card>
    );
  }

  const dt = (s: string) => new Date(s).toLocaleString(lang === "en" ? "en-GB" : "tr-TR", { dateStyle: "short", timeStyle: "short" });
  const types: Record<ContentType, string> = {
    challenge_title: t("Meydan okuma başlığı"),
    challenge_member: t("Meydan okumadaki görünen ad"),
    dietitian_profile: t("Diyetisyen adı ve unvanı"),
    dietitian_note: t("Diyetisyen notu"),
    dietitian_client: t("Danışan adı"),
    shared_report: t("Paylaşım bağlantısı"),
  };
  const reasons: Record<Report["reason"], string> = {
    offensive: t("Uygunsuz ya da saldırgan"),
    harassment: t("Taciz ya da tehdit"),
    spam: t("İstenmeyen içerik"),
    impersonation: t("Sahte kimlik ya da unvan"),
    other: t("Diğer"),
  };
  const statuses: Record<Report["status"], string> = { open: t("Bekliyor"), removed: t("İçerik kaldırıldı"), banned: t("Kullanıcı paylaşımdan çıkarıldı"), dismissed: t("Reddedildi") };

  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    await fn().finally(() => setBusy(null));
  }

  return (
    <>
      {data.reports.map((r) => (
        <Card key={r.id} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{types[r.content_type]}</p>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${isOverdue(r) ? "bg-danger/10 text-danger" : r.status === "open" ? "bg-primary-soft text-primary" : "bg-surface-2 text-muted"}`}>
              {isOverdue(r) ? t("24 saat aşıldı") : statuses[r.status]}
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-surface-2 px-3 py-2 text-sm">{r.snapshot || "—"}</p>
          <p className="text-xs text-muted">
            {t("Neden")}: {reasons[r.reason]}
            {r.details && ` · ${r.details}`}
          </p>
          <p className="break-words text-xs text-muted">
            {t("İçerik sahibi")}: {r.reported ?? r.reported_user_id} · {t("Şikayet eden")}: {r.reporter ?? t("anonim")} · {dt(r.created_at)}
            {r.resolved_at && ` · ${t("Sonuçlandı")}: ${dt(r.resolved_at)}`}
          </p>
          {r.status === "open" ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run(r.id, () => onResolve(r.id, "remove"))}>
                {t("İçeriği kaldır")}
              </Button>
              <Button size="sm" variant="danger" disabled={!!busy} onClick={() => confirm(t("İçerik kaldırılsın ve kullanıcı meydan okuma, diyetisyen ve paylaşım özelliklerinden çıkarılsın mı?")) && run(r.id, () => onResolve(r.id, "ban"))}>
                {t("Kaldır ve kullanıcıyı engelle")}
              </Button>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(r.id, () => onResolve(r.id, "dismiss"))}>
                {t("Şikayeti reddet")}
              </Button>
            </div>
          ) : (
            r.reported_banned && (
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run(r.id, () => onUnban(r.reported_user_id))}>
                {t("Paylaşıma yeniden izin ver")}
              </Button>
            )
          )}
        </Card>
      ))}
    </>
  );
}
