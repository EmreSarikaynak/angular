import { describe, expect, it } from "vitest";
import { ANNOUNCEMENT_WINDOW_MS, announcementNotice } from "@/lib/bkn/notify";

const now = new Date("2026-12-04T12:00:00Z");
const base = { announcement: "Yeni özellik: fotoğraf analizi hızlandı!", announcement_push: true, announcement_at: "2026-12-04T11:00:00Z" };

describe("duyuru bildirimi", () => {
  it("yeni duyuru telefona bildirim olarak gider", () => {
    const a = announcementNotice(base, now);
    expect(a?.notice).toEqual({ title: "BKNY", body: base.announcement, url: "/" });
    expect(a?.key).toMatch(/^[0-9a-f]{24}$/);
  });
  it("aynı duyuru aynı anahtar (kullanıcıya bir kez), yeni metin ya da yeni kayıt yeni anahtar", () => {
    const k = announcementNotice(base, now)!.key;
    expect(announcementNotice(base, new Date(now.getTime() + 3_600_000))!.key).toBe(k);
    expect(announcementNotice({ ...base, announcement: "Başka duyuru" }, now)!.key).not.toBe(k);
    expect(announcementNotice({ ...base, announcement_at: "2026-12-04T11:30:00Z" }, now)!.key).not.toBe(k);
  });
  it("boş, kapalı, zamanı belirsiz ya da 48 saatten eski duyuru gönderilmez", () => {
    expect(announcementNotice({ ...base, announcement: "  " }, now)).toBeNull();
    expect(announcementNotice({ ...base, announcement_push: false }, now)).toBeNull();
    expect(announcementNotice({ ...base, announcement_at: "" }, now)).toBeNull();
    expect(announcementNotice({ ...base, announcement_at: "bozuk" }, now)).toBeNull();
    expect(announcementNotice(base, new Date(Date.parse(base.announcement_at) + ANNOUNCEMENT_WINDOW_MS + 1))).toBeNull();
  });
});
