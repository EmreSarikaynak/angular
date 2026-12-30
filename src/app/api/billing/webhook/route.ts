import { timingSafeEqual } from "node:crypto";
import { adminClient, json, logError } from "@/lib/supabase/server";
import { rowFromEvent, transferFromEvent, type RcEvent, type SubRow } from "@/lib/billing/revenuecat";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type DbError = { message: string; code?: string } | null;

/** Satırı yalnızca eldeki kayıttan eski değilse yazar: geciken ya da yinelenen olay, yeni durumu geri almaz. */
async function save(row: SubRow): Promise<DbError> {
  const db = adminClient();
  const { user_id, ...values } = row;
  const upd = await db.from("subscriptions").update(values).eq("user_id", user_id).lte("updated_at", row.updated_at).select("user_id");
  if (upd.error || upd.data.length) return upd.error;
  return (await db.from("subscriptions").upsert(row, { onConflict: "user_id", ignoreDuplicates: true })).error;
}

/** Abonelik başka hesaba geçince önceki hesabın süren kaydı yeni hesaba taşınır, öncekinin Premium'u biter. */
async function transfer(t: { from: string[]; to: string; at: string }): Promise<DbError> {
  if (!t.from.length) return null;
  const { data, error } = await adminClient().from("subscriptions").select("*").in("user_id", t.from).order("period_end", { ascending: false, nullsFirst: false }).limit(1);
  if (error) return error;
  const current = (data as SubRow[])[0];
  if (!current) return null;
  const { status, product_id, store, period_end, will_renew } = current;
  const saved = await save({ user_id: t.to, status, product_id, store, period_end, will_renew, updated_at: t.at });
  if (saved) return saved;
  return (await adminClient().from("subscriptions").update({ status: "expired", will_renew: false, updated_at: t.at }).in("user_id", t.from)).error;
}

/** RevenueCat webhook'u: abonelik olaylarını subscriptions tablosuna yazar. Yetkilendirme: Authorization: Bearer <REVENUECAT_WEBHOOK_SECRET>. */
export async function POST(req: Request) {
  const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
  if (!secret) return json({ error: "not_configured" }, 503);
  const auth = req.headers.get("authorization") ?? "";
  if (!same(auth, `Bearer ${secret}`)) return json({ error: "unauthorized" }, 401);

  let event: RcEvent | undefined;
  try {
    event = ((await req.json()) as { event?: RcEvent }).event;
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (!event) return json({ error: "bad_request" }, 400);

  const moved = transferFromEvent(event);
  const row = rowFromEvent(event);
  if (!moved && !row) return json({ ok: true, ignored: true });
  const error = moved ? await transfer(moved) : await save(row!);
  // 23503: hesap silinmiş. Yeniden denemek sonuç değiştirmeyeceği için olay kabul edilir.
  if (error?.code === "23503") return json({ ok: true, ignored: true });
  if (error) {
    await logError("billing_webhook", error.message, { type: event.type });
    return json({ error: "db_error" }, 500);
  }
  return json({ ok: true });
}
