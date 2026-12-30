"use client";
import { useCallback, useState } from "react";
import { Ban, Flag, MoreHorizontal } from "lucide-react";
import { useApp } from "./app-provider";
import { Button, Chip, cx, Field, Sheet, Textarea } from "./ui";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/errors";
import type { Vars } from "@/lib/i18n";

export type ContentType = "challenge_title" | "challenge_member" | "dietitian_profile" | "dietitian_note" | "dietitian_client" | "shared_report";
type Reason = "offensive" | "harassment" | "spam" | "impersonation" | "other";
type Send = (body: Record<string, unknown>) => Promise<unknown>;

const viaApi: Send = (body) => api("/api/moderation", { body });

/**
 * Başka bir kullanıcının içeriğinin yanındaki "Şikayet et / Engelle" menüsü (App Store 1.2).
 * `send` ve `onBlock` yalnızca oturumsuz açılabilen paylaşım sayfasında değiştirilir.
 */
export function ContentActions({
  type,
  id,
  name,
  blockEffect,
  onDone,
  className,
  t: tProp,
  send = viaApi,
  onBlock,
}: {
  type: ContentType;
  id: string;
  /** İçeriğin sahibi ya da içeriğin kendisi; menü başlığında gösterilir. */
  name: string;
  /** Engellemenin bu ekrandaki sonucu (kullanıcıya önceden söylenir). */
  blockEffect: string;
  onDone: (blocked: boolean) => void;
  className?: string;
  t?: (s: string, v?: Vars) => string;
  send?: Send;
  onBlock?: () => void;
}) {
  const app = useApp();
  const t = tProp ?? app.t;
  const [view, setView] = useState<"menu" | "report" | "block" | null>(null);
  const [reason, setReason] = useState<Reason>("offensive");
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => !busy && setView(null), [busy]);

  function openMenu() {
    setReason("offensive");
    setDetails("");
    setAlsoBlock(true);
    setError(null);
    setView("menu");
  }

  async function run(action: "report" | "block") {
    const block = action === "block" || alsoBlock;
    setBusy(true);
    setError(null);
    try {
      if (action === "report") await send({ action, type, id, reason, details: details.trim() || undefined, block: onBlock ? undefined : block });
      else if (!onBlock) await send({ action, type, id });
      if (block) onBlock?.();
      setView(null);
      app.toast(action === "report" ? t("Şikayetiniz alındı. 24 saat içinde incelenecek.") : t("Kişi engellendi."));
      onDone(block);
    } catch (e) {
      setError(errorText(e instanceof ApiError ? e.code : "", t));
    } finally {
      setBusy(false);
    }
  }

  const reasons: [Reason, string][] = [
    ["offensive", t("Uygunsuz ya da saldırgan")],
    ["harassment", t("Taciz ya da tehdit")],
    ["spam", t("İstenmeyen içerik")],
    ["impersonation", t("Sahte kimlik ya da unvan")],
    ["other", t("Diğer")],
  ];
  const failure = error && (
    <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
      {error}
    </p>
  );

  return (
    <>
      <button type="button" onClick={openMenu} aria-label={t("{name}: şikayet et veya engelle", { name })} className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2", className)}>
        <MoreHorizontal size={18} />
      </button>
      <Sheet open={view !== null} onClose={close} title={view === "report" ? t("Şikayet et") : view === "block" ? t("Engelle") : name}>
        {view === "menu" && (
          <div className="space-y-2">
            <Button variant="secondary" size="lg" className="w-full" onClick={() => setView("report")}>
              <Flag size={17} />
              {t("Şikayet et")}
            </Button>
            <Button variant="secondary" size="lg" className="w-full text-danger" onClick={() => setView("block")}>
              <Ban size={17} />
              {t("Engelle")}
            </Button>
          </div>
        )}
        {view === "report" && (
          <div className="space-y-3">
            <Field label={t("Neden şikayet ediyorsunuz?")}>
              <div className="flex flex-wrap gap-2">
                {reasons.map(([k, label]) => (
                  <Chip key={k} active={reason === k} onClick={() => setReason(k)}>
                    {label}
                  </Chip>
                ))}
              </div>
            </Field>
            <Field label={t("Açıklama (isteğe bağlı)")}>
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--primary)]" />
              <span>{t("Bu kişiyi engelle. {effect}", { effect: blockEffect })}</span>
            </label>
            <p className="text-xs text-muted">{t("Şikayet ettiğiniz metin ve açıklamanız BKNY ekibine iletilir ve 24 saat içinde incelenir. Şikayet edilen kişiye kimliğiniz bildirilmez.")}</p>
            {failure}
            <Button size="lg" className="w-full" loading={busy} onClick={() => run("report")}>
              {t("Şikayeti gönder")}
            </Button>
          </div>
        )}
        {view === "block" && (
          <div className="space-y-3">
            <p className="text-sm">{t("{name} engellensin mi?", { name })}</p>
            <p className="text-sm text-muted">{blockEffect}</p>
            {failure}
            <div className="flex gap-2">
              <Button variant="secondary" size="lg" className="flex-1" disabled={busy} onClick={close}>
                {t("Vazgeç")}
              </Button>
              <Button variant="danger" size="lg" className="flex-1" loading={busy} onClick={() => run("block")}>
                {t("Engelle")}
              </Button>
            </div>
          </div>
        )}
      </Sheet>
    </>
  );
}
