"use client";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "./app-provider";
import { Button } from "./ui";
import { api } from "@/lib/api";

/** Profil: yapay zekâ onayını görme, verme ve geri alma. */
export function AiConsentControl() {
  const { t, lang, config, online, askAiConsent, refreshConfig, toast } = useApp();
  const [busy, setBusy] = useState(false);
  if (!config) return null;
  const given = config.ai_consent;

  async function toggle() {
    if (!given) {
      if (await askAiConsent()) toast(t("Yapay zekâ özellikleri açıldı."));
      return;
    }
    if (!confirm(t("Yapay zekâ onayınız geri alınsın mı? Bundan sonra Google Gemini'ye veri gönderilmez; yapay zekâ özellikleri siz yeniden onay verene kadar çalışmaz."))) return;
    setBusy(true);
    try {
      await api("/api/consent", { body: { action: "ai-revoke" } });
      await refreshConfig();
      toast(t("Yapay zekâ onayınız geri alındı."), "info");
    } catch {
      toast(t("Kaydedilemedi."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{t("Yapay zekâ onayı (Google Gemini)")}</p>
        <p className="text-xs text-muted">
          {given
            ? t("{d} tarihinde onay verdiniz.", { d: config.ai_consent_at ? new Date(config.ai_consent_at).toLocaleDateString(lang === "en" ? "en-GB" : "tr-TR", { dateStyle: "long" }) : "" })
            : t("Onay verilmedi. Google Gemini'ye hiçbir veri gönderilmiyor.")}
        </p>
      </div>
      <Button size="sm" variant="secondary" className="shrink-0" loading={busy} disabled={!online} onClick={toggle}>
        {given ? t("Onayı geri al") : t("İncele ve onayla")}
      </Button>
    </div>
  );
}

/** Profil: engellenen kişiler ve engeli kaldırma. */
export function BlockedUsers() {
  const { t, online, toast } = useApp();
  const [blocks, setBlocks] = useState<{ id: string; label: string | null }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBlocks((await api<{ blocks: { id: string; label: string | null }[] }>("/api/moderation")).blocks);
    } catch {
      /* çevrimdışı: liste gösterilmez */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function unblock(id: string) {
    setBusy(id);
    try {
      setBlocks((await api<{ blocks: { id: string; label: string | null }[] }>("/api/moderation", { body: { action: "unblock", id } })).blocks);
      toast(t("Engel kaldırıldı."));
    } catch {
      toast(t("İşlem tamamlanamadı. Lütfen tekrar deneyin."), "error");
    } finally {
      setBusy(null);
    }
  }

  if (!blocks) return null;
  return (
    <div>
      <p className="text-sm font-medium">{t("Engellenen kişiler")}</p>
      {blocks.length === 0 ? (
        <p className="text-xs text-muted">{t("Kimseyi engellemediniz.")}</p>
      ) : (
        <ul className="mt-1 divide-y divide-border">
          {blocks.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 truncate text-sm">{b.label ?? "—"}</span>
              <Button size="sm" variant="secondary" className="shrink-0" loading={busy === b.id} disabled={!online || !!busy} onClick={() => unblock(b.id)}>
                {t("Engeli kaldır")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
