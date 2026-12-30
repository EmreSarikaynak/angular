import { after } from "next/server";
import { z } from "zod";
import { blockUser, CONTENT_TYPES, notifyAdminsOfReport, resolveTarget } from "@/lib/moderation/server";
import { adminClient, authenticate, json, logError } from "@/lib/supabase/server";

const MAX_REPORTS_PER_DAY = 20;
const MAX_OPEN_ANONYMOUS = 10;

async function blockList(userId: string) {
  const { data, error } = await adminClient().from("user_blocks").select("id, label, created_at").eq("blocker_id", userId).order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  // Engellenen kişinin kimliği (user_id) istemciye gönderilmez.
  return { blocks: data ?? [] };
}

/** Kullanıcının engellediği kişiler. */
export async function GET(req: Request) {
  const auth = await authenticate(req);
  if (!auth) return json({ error: "unauthorized" }, 401);
  try {
    return json(await blockList(auth.user.id));
  } catch (e) {
    await logError("moderation", (e as Error).message, null, auth.user.id);
    return json({ error: "server_error" }, 500);
  }
}

const target = { type: z.enum(CONTENT_TYPES), id: z.string().min(36).max(50) };
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("report"), ...target, reason: z.enum(["offensive", "harassment", "spam", "impersonation", "other"]), details: z.string().trim().max(500).optional(), block: z.boolean().optional() }),
  z.object({ action: z.literal("block"), ...target }),
  z.object({ action: z.literal("unblock"), id: z.string().uuid() }),
]);

/**
 * Şikâyet et / engelle / engeli kaldır. Paylaşım bağlantısı oturum açmadan görüntülendiği için yalnızca
 * o içerik türünde oturumsuz şikâyet kabul edilir; diğer her şey oturum ister.
 */
export async function POST(req: Request) {
  const auth = await authenticate(req);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: auth ? "bad_request" : "unauthorized" }, auth ? 400 : 401);
  const input = parsed.data;
  if (!auth && !(input.action === "report" && input.type === "shared_report")) return json({ error: "unauthorized" }, 401);
  const uid = auth?.user.id ?? null;
  const db = adminClient();
  try {
    if (input.action === "unblock") {
      const { data, error } = await db.from("user_blocks").delete().eq("id", input.id).eq("blocker_id", uid!).select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) return json({ error: "not_found" }, 404);
      return json(await blockList(uid!));
    }

    const found = await resolveTarget(uid, input.type, input.id);
    if (!found) return json({ error: "content_not_found" }, 404);
    if (found.ownerId === uid) return json({ error: "own_content" }, 400);

    if (input.action === "report") {
      const recent = uid
        ? await db.from("content_reports").select("id", { count: "exact", head: true }).eq("reporter_id", uid).gte("created_at", new Date(Date.now() - 86_400_000).toISOString())
        : await db.from("content_reports").select("id", { count: "exact", head: true }).is("reporter_id", null).eq("content_id", found.contentId).eq("status", "open");
      if (recent.error) throw new Error(recent.error.message);
      if ((recent.count ?? 0) >= (uid ? MAX_REPORTS_PER_DAY : MAX_OPEN_ANONYMOUS)) return json({ error: "too_many_reports" }, 429);
      const { error } = await db.from("content_reports").insert({ reporter_id: uid, reported_user_id: found.ownerId, content_type: input.type, content_id: found.contentId, snapshot: found.snapshot.slice(0, 2000), reason: input.reason, details: input.details || null });
      // 23505: aynı içerik için açık şikâyeti zaten var.
      if (error && error.code !== "23505") throw new Error(error.message);
      if (!error) after(() => notifyAdminsOfReport().catch((e) => logError("moderation.notify", (e as Error).message)));
    }
    if (uid && (input.action === "block" || input.block)) await blockUser(uid, found);
    return json({ ok: true });
  } catch (e) {
    await logError("moderation", (e as Error).message, { action: input.action }, uid);
    return json({ error: "server_error" }, 500);
  }
}
