import { createHash } from "node:crypto";
import { adminClient, authenticate, json, logError, serverConfigured } from "@/lib/supabase/server";
import { buildReport } from "@/lib/bkn/report";
import { hashShareToken, hiddenUsers } from "@/lib/moderation/server";
import { forOthers } from "@/lib/moderation/words";

/**
 * Paylaşım bağlantısının salt okunur verisi. Kimlik doğrulama gerekmez; erişim, bağlantıdaki
 * 256 bitlik gizli belirteçle sağlanır. Süresi dolmuş ya da iptal edilmiş bağlantı 404 döner.
 * Yalnızca kullanıcının bağlantıyı oluştururken seçtiği bölümler gönderilir; soyad, e-posta,
 * doğum tarihi, fotoğraflar, notlar ve sohbet geçmişi hiçbir zaman paylaşılmaz.
 * Bağlantıyı açan kişi oturum açmışsa ve aralarında engel varsa, ya da sahibi paylaşım özelliklerinden
 * çıkarılmışsa bağlantı yok sayılır.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/share/[token]">) {
  const { token } = await ctx.params;
  if (!serverConfigured() || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) return json({ error: "not_found" }, 404);
  const db = adminClient();
  try {
    const { data: link } = await db.from("share_links").select("*").eq("token_hash", hashShareToken(token)).maybeSingle();
    if (!link || link.revoked_at || new Date(link.expires_at).getTime() < Date.now()) return json({ error: "not_found" }, 404);
    const viewer = req.headers.has("authorization") ? await authenticate(req) : null;
    if ((await hiddenUsers(viewer?.user.id ?? null, [link.user_id])).size) return json({ error: "not_found" }, 404);

    const report = await buildReport(link);
    if (!report) return json({ error: "not_found" }, 404);

    await db.from("share_links").update({ last_viewed_at: new Date().toISOString(), view_count: (link.view_count ?? 0) + 1 }).eq("id", link.id);

    return json(
      {
        ...report,
        label: forOthers(link.label),
        expires_at: link.expires_at,
        // Oturumsuz görüntüleyen, aynı kişinin bütün bağlantılarını kendi cihazında gizleyebilsin diye geri çevrilemez kişi işareti.
        owner_ref: createHash("sha256").update(`bkny-share-owner:${link.user_id}`).digest("hex").slice(0, 32),
        own: viewer?.user.id === link.user_id,
        signed_in: !!viewer,
      },
      200,
      { "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" },
    );
  } catch (e) {
    await logError("share.view", (e as Error).message);
    return json({ error: "server_error" }, 500);
  }
}
