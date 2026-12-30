"use client";
import { useCallback, useState } from "react";
import Link from "next/link";
import { useApp } from "./app-provider";
import { Button, Sheet } from "./ui";
import { api } from "@/lib/api";
import { TERMS_VERSION } from "@/lib/consent";

/**
 * Kayıttan sonra değişen (ya da hiç kabul edilmemiş) kullanım koşulları için kabul penceresi. Ertelenebilir;
 * kabul edilene kadar yalnızca başkalarına görünen içerik oluşturan işlemler sunucuda reddedilir.
 */
export function TermsPrompt() {
  const { t, config, profile, refreshConfig, toast } = useApp();
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const postpone = useCallback(() => setLater(true), []);
  if (!profile?.onboarded_at || config?.terms_accepted !== false) return null;

  async function accept() {
    setBusy(true);
    try {
      await api("/api/consent", { body: { action: "terms-accept", version: TERMS_VERSION } });
      await refreshConfig();
      setLater(true);
    } catch {
      toast(t("Kaydedilemedi."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={!later}
      onClose={postpone}
      title={t("Kullanım koşulları güncellendi")}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" size="lg" disabled={busy} onClick={postpone}>
            {t("Daha sonra")}
          </Button>
          <Button size="lg" className="flex-1" loading={busy} onClick={accept}>
            {t("Kabul ediyorum")}
          </Button>
        </div>
      }
    >
      <div className="space-y-2 text-sm">
        <p>{t("Uygunsuz içeriğe ve kötüye kullanıma sıfır tolerans gösteriyoruz. Şikayetleri 24 saat içinde inceler, uygunsuz içeriği kaldırır ve sorumlu kullanıcıyı paylaşım özelliklerinden çıkarırız.")}</p>
        <p className="text-muted">
          {t("Meydan okuma, diyetisyen ve paylaşım özelliklerini kullanmak için güncel koşulları kabul etmelisiniz.")}{" "}
          <Link href="/terms" target="_blank" className="font-medium text-primary underline">
            {t("Kullanım koşulları")}
          </Link>
        </p>
      </div>
    </Sheet>
  );
}
