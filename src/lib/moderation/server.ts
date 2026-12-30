import "server-only";
import { createHash } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { termsAccepted } from "../consent-server";
import { fcmConfigured, sendFcm } from "../bkn/fcm";
import { adminClient, json } from "../supabase/server";
import { forOthers, isObjectionable, REMOVED } from "./words";

export const CONTENT_TYPES = ["challenge_title", "challenge_member", "dietitian_profile", "dietitian_note", "dietitian_client", "shared_report"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

/** Sorgu hatasında istisna atar: engel/şikâyet durumu okunamıyorsa içerik gösterilmez. */
function must<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/** Yönetici kararıyla paylaşım özelliklerinden çıkarılmış mı? */
export async function isSocialBanned(userId: string): Promise<boolean> {
  return !!must(await adminClient().from("user_limits").select("social_banned_at").eq("user_id", userId).maybeSingle())?.social_banned_at;
}

/**
 * `ids` içinden `viewer`'ın GÖRMEMESİ gereken kullanıcılar: aralarında (hangi yönde olursa olsun) engel bulunanlar
 * ve yönetici tarafından paylaşım özelliklerinden çıkarılanlar.
 */
export async function hiddenUsers(viewer: string | null, ids: string[]): Promise<Set<string>> {
  const others = [...new Set(ids)].filter((id) => id !== viewer);
  const hidden = new Set<string>();
  if (!others.length) return hidden;
  const db = adminClient();
  const [banned, iBlocked, blockedMe] = await Promise.all([
    db.from("user_limits").select("user_id").in("user_id", others).not("social_banned_at", "is", null),
    viewer ? db.from("user_blocks").select("blocked_id").eq("blocker_id", viewer).in("blocked_id", others) : null,
    viewer ? db.from("user_blocks").select("blocker_id").eq("blocked_id", viewer).in("blocker_id", others) : null,
  ]);
  for (const r of must(banned) ?? []) hidden.add(r.user_id);
  if (iBlocked) for (const r of must(iBlocked) ?? []) hidden.add(r.blocked_id);
  if (blockedMe) for (const r of must(blockedMe) ?? []) hidden.add(r.blocker_id);
  return hidden;
}

/**
 * Başka kullanıcının göreceği içerik oluşturan her işlemden önce: hesap çıkarılmamış olmalı, güncel kullanım
 * koşulları kabul edilmiş olmalı ve metinler uygunsuz kelime içermemeli. Sorun yoksa null döner.
 */
export async function contentGate(user: User, texts: (string | null | undefined)[] = []): Promise<Response | null> {
  if (await isSocialBanned(user.id)) return json({ error: "social_banned" }, 403);
  if (!(await termsAccepted(user))) return json({ error: "terms_required" }, 403);
  if (texts.some(isObjectionable)) return json({ error: "inappropriate_content" }, 422);
  return null;
}

const fullName = (p: { first_name: string | null; last_name: string | null } | null | undefined) => [p?.first_name, p?.last_name].filter(Boolean).join(" ");
export const hashShareToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface Target {
  ownerId: string;
  contentId: string;
  /** Şikâyet anındaki metin (yönetici inceler). */
  snapshot: string;
  /** Engellenenler listesinde görünecek ad. */
  label: string;
}

/**
 * Şikâyet/engelleme hedefini çözer. İçeriği gerçekten GÖREBİLEN kullanıcı dışında kimse için sonuç dönmez;
 * böylece uç, başkalarının içeriğini ya da varlığını yoklamak için kullanılamaz.
 */
export async function resolveTarget(viewer: string | null, type: ContentType, id: string): Promise<Target | null> {
  const db = adminClient();
  if (type === "shared_report") {
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(id)) return null;
    const link = must(await db.from("share_links").select("id, user_id, label, revoked_at, expires_at").eq("token_hash", hashShareToken(id)).maybeSingle());
    if (!link || link.revoked_at || new Date(link.expires_at).getTime() < Date.now()) return null;
    const p = must(await db.from("profiles").select("first_name").eq("id", link.user_id).maybeSingle());
    const name = p?.first_name || "—";
    return { ownerId: link.user_id, contentId: link.id, snapshot: [name, link.label].filter(Boolean).join(" · "), label: name };
  }
  if (!viewer || !/^[0-9a-f-]{36}$/i.test(id)) return null;

  if (type === "challenge_title" || type === "challenge_member") {
    let member: { challenge_id: string; user_id: string; display_name: string } | null = null;
    if (type === "challenge_member") {
      member = must(await db.from("challenge_members").select("challenge_id, user_id, display_name").eq("id", id).maybeSingle());
      if (!member) return null;
    }
    const challengeId = member?.challenge_id ?? id;
    const mine = must(await db.from("challenge_members").select("user_id").eq("challenge_id", challengeId).eq("user_id", viewer).maybeSingle());
    if (!mine) return null;
    if (member) return { ownerId: member.user_id, contentId: id, snapshot: member.display_name, label: member.display_name };
    const c = must(await db.from("challenges").select("owner_id, title").eq("id", challengeId).maybeSingle());
    if (!c) return null;
    const owner = must(await db.from("challenge_members").select("display_name").eq("challenge_id", challengeId).eq("user_id", c.owner_id).maybeSingle());
    return { ownerId: c.owner_id, contentId: challengeId, snapshot: c.title, label: owner?.display_name ?? c.title };
  }

  if (type === "dietitian_note") {
    const note = must(await db.from("dietitian_notes").select("author_id, content, link_id").eq("id", id).eq("visible_to_client", true).maybeSingle());
    if (!note) return null;
    const link = must(await db.from("dietitian_clients").select("id").eq("id", note.link_id).eq("client_id", viewer).maybeSingle());
    if (!link) return null;
    const d = must(await db.from("dietitians").select("display_name").eq("user_id", note.author_id).maybeSingle());
    return { ownerId: note.author_id, contentId: id, snapshot: note.content, label: d?.display_name ?? "—" };
  }

  const link = must(await db.from("dietitian_clients").select("id, dietitian_id, client_id").eq("id", id).eq(type === "dietitian_profile" ? "client_id" : "dietitian_id", viewer).maybeSingle());
  if (!link) return null;
  if (type === "dietitian_profile") {
    const d = must(await db.from("dietitians").select("display_name, title").eq("user_id", link.dietitian_id).maybeSingle());
    return { ownerId: link.dietitian_id, contentId: id, snapshot: [d?.display_name, d?.title].filter(Boolean).join(" · "), label: d?.display_name ?? "—" };
  }
  const name = fullName(must(await db.from("profiles").select("first_name, last_name").eq("id", link.client_id).maybeSingle())) || "—";
  return { ownerId: link.client_id, contentId: id, snapshot: name, label: name };
}

/** İki kişi arasındaki etkin diyetisyen bağlantılarını bitirir; danışan tarafı bitirdiyse hakkındaki notlar da silinir. */
async function endLinks(dietitianId: string, clientId: string, by: "client" | "dietitian") {
  const db = adminClient();
  const ended = must(await db.from("dietitian_clients").update({ ended_at: new Date().toISOString(), ended_by: by }).eq("dietitian_id", dietitianId).eq("client_id", clientId).is("ended_at", null).select("id"));
  if (by === "client" && ended?.length) must(await db.from("dietitian_notes").delete().in("link_id", ended.map((l) => l.id)));
}

/** Engeller: meydan okumalarda iki taraf birbirine görünmez olur, aradaki diyetisyen bağlantısı hemen kesilir. */
export async function blockUser(blocker: string, target: Target) {
  const label = (forOthers(target.label) ?? "").slice(0, 170) || "—";
  must(await adminClient().from("user_blocks").upsert({ blocker_id: blocker, blocked_id: target.ownerId, label }, { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true }));
  await endLinks(target.ownerId, blocker, "client");
  await endLinks(blocker, target.ownerId, "dietitian");
}

/** Yönetici: şikâyet edilen içeriği yayından kaldırır. Kullanıcının kendi sağlık kayıtlarına dokunulmaz. */
export async function removeContent(type: ContentType, contentId: string) {
  const db = adminClient();
  const now = new Date().toISOString();
  if (type === "challenge_title") must(await db.from("challenges").update({ title: REMOVED }).eq("id", contentId));
  else if (type === "challenge_member") must(await db.from("challenge_members").update({ display_name: REMOVED }).eq("id", contentId));
  else if (type === "dietitian_note") must(await db.from("dietitian_notes").delete().eq("id", contentId));
  else if (type === "shared_report") must(await db.from("share_links").update({ revoked_at: now }).eq("id", contentId).is("revoked_at", null));
  else if (type === "dietitian_client") must(await db.from("dietitian_clients").update({ ended_at: now, ended_by: "client" }).eq("id", contentId).is("ended_at", null));
  else {
    const link = must(await db.from("dietitian_clients").select("dietitian_id").eq("id", contentId).maybeSingle());
    if (link) must(await db.from("dietitians").update({ display_name: REMOVED, title: null, updated_at: now }).eq("user_id", link.dietitian_id));
  }
}

/** Yönetici: kullanıcıyı tüm paylaşım özelliklerinden çıkarır; etkin bağlantı ve paylaşımları kapatır. */
export async function banFromSocial(userId: string) {
  const db = adminClient();
  const now = new Date().toISOString();
  must(await db.from("user_limits").upsert({ user_id: userId, social_banned_at: now, updated_at: now }, { onConflict: "user_id" }));
  must(await db.from("dietitian_clients").update({ ended_at: now, ended_by: "dietitian" }).eq("dietitian_id", userId).is("ended_at", null));
  must(await db.from("dietitian_clients").update({ ended_at: now, ended_by: "client" }).eq("client_id", userId).is("ended_at", null));
  must(await db.from("share_links").update({ revoked_at: now }).eq("user_id", userId).is("revoked_at", null));
}

export async function unbanFromSocial(userId: string) {
  must(await adminClient().from("user_limits").update({ social_banned_at: null, updated_at: new Date().toISOString() }).eq("user_id", userId));
}

/** Yeni şikâyeti yöneticilerin telefonuna bildirir (24 saatlik süre için). Şikâyetin içeriği bildirimde yer almaz. */
export async function notifyAdminsOfReport() {
  if (!fcmConfigured()) return;
  const db = adminClient();
  const admins = must(await db.from("admins").select("user_id")) ?? [];
  if (!admins.length) return;
  const ids = admins.map((a) => a.user_id);
  const [devices, profiles] = await Promise.all([db.from("device_tokens").select("token, user_id").in("user_id", ids), db.from("profiles").select("id, language").in("id", ids)]);
  await Promise.all(
    (devices.data ?? []).map((d) => {
      const en = profiles.data?.find((p) => p.id === d.user_id)?.language === "en";
      return sendFcm(d.token, { title: en ? "New content report" : "Yeni içerik şikâyeti", body: en ? "Review it within 24 hours." : "24 saat içinde incelenmeli.", url: "/admin?tab=reports", tag: "content-report" });
    }),
  );
}
