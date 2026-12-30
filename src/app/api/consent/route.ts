import { z } from "zod";
import { AI_CONSENT_VERSION, TERMS_VERSION } from "@/lib/consent";
import { acceptTerms, grantAiConsent, revokeAiConsent } from "@/lib/consent-server";
import { authenticate, json, logError } from "@/lib/supabase/server";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ai-grant"), version: z.string().max(40), lang: z.enum(["tr", "en"]) }),
  z.object({ action: z.literal("ai-revoke") }),
  z.object({ action: z.literal("terms-accept"), version: z.string().max(40) }),
]);

/** Yapay zekâ açık onayı (ver / geri al) ve kullanım koşullarının kabulü. */
export async function POST(req: Request) {
  const auth = await authenticate(req);
  if (!auth) return json({ error: "unauthorized" }, 401);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "bad_request" }, 400);
  const input = parsed.data;
  // Kullanıcı eski bir metni (açık kalmış sekme) onaylıyorsa kayıt yapılmaz; sayfa yenilenip güncel metin gösterilir.
  if (input.action === "ai-grant" && input.version !== AI_CONSENT_VERSION) return json({ error: "consent_outdated" }, 409);
  if (input.action === "terms-accept" && input.version !== TERMS_VERSION) return json({ error: "consent_outdated" }, 409);
  try {
    if (input.action === "ai-grant") await grantAiConsent(auth.user.id, input.lang);
    else if (input.action === "ai-revoke") await revokeAiConsent(auth.user.id);
    else await acceptTerms(auth.user.id);
    return json({ ok: true });
  } catch (e) {
    await logError("consent", (e as Error).message, { action: input.action }, auth.user.id);
    return json({ error: "server_error" }, 500);
  }
}
