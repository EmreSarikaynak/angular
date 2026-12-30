// App Review akışları: yapay zekâ onayı, şikâyet/engelleme, yönetim paneli. iPad boyutunda çalışır.
//   node --env-file=.env.local tests/e2e/safety.cjs [ekran-görüntüsü-klasörü]
const { chromium, devices } = require("playwright");
const { createClient } = require("@supabase/supabase-js");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const APP = process.env.APP_URL ?? "http://127.0.0.1:3000";
const SHOTS = process.argv[2] || path.join(__dirname, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const service = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { TERMS_VERSION } = Object.fromEntries([...fs.readFileSync("src/lib/consent.ts", "utf8").matchAll(/(\w+_VERSION) = "([^"]+)"/g)].map((m) => [m[1], m[2]]));
const stamp = Date.now();
const errors = [];
let step = 0;
const ok = (name) => console.log(`  ✓ ${String(++step).padStart(2, "0")} ${name}`);

/** Hesabı doğrudan oluşturur (kayıt formu run.cjs içinde sınanır) ve arayüzden giriş yapar. */
async function signIn(browser, name, device, meta = { terms_version: TERMS_VERSION }) {
  const email = `${name.toLowerCase()}${stamp}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password: "Test-parola-123", email_confirm: true, user_metadata: { first_name: name, last_name: "Test", ...meta } });
  assert.ifError(error);
  const id = data.user.id;
  await service.from("profiles").update({ onboarded_at: new Date().toISOString(), birth_date: "1990-01-01", sex: "female", height_cm: 168, weight_kg: 70, kcal_target: 1800, protein_target_g: 100 }).eq("id", id);
  const ctx = await browser.newContext({ ...device, locale: "tr-TR", timezoneId: "Europe/Istanbul" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  page.on("dialog", (d) => d.accept());
  await page.goto(APP + "/login");
  await page.getByLabel("E-posta").fill(email);
  await page.getByLabel("Şifre").fill("Test-parola-123");
  await page.getByRole("button", { name: "Giriş yap" }).click();
  await page.getByRole("heading", { name: new RegExp(`, ${name}$`) }).waitFor();
  return { page, id, email };
}

(async () => {
  const browser = await chromium.launch();
  const ipad = devices["iPad Pro 11"];
  const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, `${n}.png`) });
  const [ada, ece, yonetici] = await Promise.all([signIn(browser, "Ada", ipad), signIn(browser, "Ece", devices["iPhone 13"], {}), signIn(browser, "Yonca", ipad)]);
  await service.from("admins").upsert({ user_id: yonetici.id });

  // 1. Koşulları henüz kabul etmemiş (eski) kullanıcı
  await ece.page.getByRole("heading", { name: "Kullanım koşulları güncellendi" }).waitFor();
  await shot(ece.page, "50-kosullar");
  await ece.page.getByRole("button", { name: "Kabul ediyorum" }).click();
  await ece.page.getByRole("heading", { name: "Kullanım koşulları güncellendi" }).waitFor({ state: "detached" });
  assert.equal((await service.from("terms_acceptances").select("version").eq("user_id", ece.id)).data[0].version, TERMS_VERSION);
  ok("eski kullanıcı güncel koşulları kabul eder");

  // 2. Asistanda onay: vazgeç → istek gitmez; onayla → çalışır; profilden geri al
  const p = ada.page;
  const aiCalls = [];
  p.on("request", (r) => r.url().includes("/api/ai/") && aiCalls.push(r.url()));
  // Yapılandırma geç gelse bile onay durumu öğrenilmeden istek gönderilmez.
  await p.route("**/api/config", async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  await p.goto(APP + "/assistant");
  await p.getByRole("textbox").first().fill("Bugün ne yesem?");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Yapay zekâ için onayınız gerekiyor" }).waitFor();
  await p.waitForTimeout(400);
  await shot(p, "51-yz-onay-ipad");
  await p.getByRole("button", { name: "Vazgeç", exact: true }).click();
  await p.getByText("hiçbir veri gönderilmedi", { exact: false }).waitFor();
  assert.deepEqual(aiCalls, [], "onaysız istek gönderildi");
  await p.unroute("**/api/config");
  await p.goto(APP + "/profile");
  await p.getByRole("button", { name: /Verileriniz ve gizlilik/ }).click();
  await p.getByRole("button", { name: "İncele ve onayla" }).click();
  await p.getByRole("button", { name: "Onaylıyorum" }).click();
  await p.getByText("tarihinde onay verdiniz", { exact: false }).waitFor();
  await shot(p, "52-profil-onay");
  await p.getByRole("button", { name: "Onayı geri al" }).click();
  await p.getByText("Google Gemini'ye hiçbir veri gönderilmiyor", { exact: false }).waitFor();
  assert.equal((await service.from("ai_consents").select("id").eq("user_id", ada.id).is("revoked_at", null)).data.length, 0);
  ok("yapay zekâ onayı: vazgeçince istek gitmez; profilden verilir ve geri alınır");

  // 3. Meydan okumada şikâyet + engelleme
  const token = async (u) => (await u.page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.endsWith("-auth-token"))[1]).access_token));
  const api = async (u, body) => (await fetch(APP + "/api/challenges", { method: "POST", headers: { Authorization: `Bearer ${await token(u)}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  const made = await api(ece, { action: "create", title: "Kötü başlık", metric: "logging", days: 7, display_name: "Ece" });
  await api(ada, { action: "join", code: made.challenges[0].join_code, display_name: "Ada" });
  await p.goto(APP + "/challenges");
  await p.getByRole("button", { name: "Kötü başlık: şikayet et veya engelle" }).click();
  await p.getByRole("button", { name: "Şikayet et", exact: true }).click();
  await p.getByLabel("Açıklama (isteğe bağlı)").fill("Uygunsuz");
  await p.waitForTimeout(400);
  await shot(p, "53-sikayet-ipad");
  await p.getByRole("button", { name: "Şikayeti gönder" }).click();
  await p.getByText("24 saat içinde incelenecek", { exact: false }).waitFor();
  await p.getByText("Kötü başlık").waitFor({ state: "detached" });
  await p.goto(APP + "/profile");
  await p.getByRole("button", { name: /Verileriniz ve gizlilik/ }).click();
  await p.getByRole("button", { name: "Engeli kaldır" }).click();
  await p.getByText("Kimseyi engellemediniz.").waitFor();
  ok("şikâyet + engel içeriği hemen gizler; engel profilden kaldırılır");

  // 4. Yönetici şikâyeti sonuçlandırır
  const a = yonetici.page;
  await a.goto(APP + "/admin?tab=reports");
  const card = a.locator(".rounded-2xl", { hasText: "Kötü başlık" }).last();
  await card.waitFor();
  await shot(a, "54-yonetim-sikayet");
  await card.getByRole("button", { name: "Kaldır ve kullanıcıyı engelle" }).click();
  await a.getByText("Kullanıcı paylaşımdan çıkarıldı").first().waitFor();
  assert.ok((await service.from("user_limits").select("social_banned_at").eq("user_id", ece.id).single()).data.social_banned_at);
  await ece.page.goto(APP + "/challenges");
  await ece.page.waitForLoadState("networkidle");
  assert.equal(await ece.page.getByText("Kötü başlık").count(), 0);
  ok("yönetici içeriği kaldırır ve kullanıcıyı engeller");

  // 5. İngilizce metinler
  await service.from("profiles").update({ language: "en" }).eq("id", ada.id);
  await p.evaluate(() => localStorage.clear());
  await p.goto(APP + "/terms");
  await shot(p, "55-kosullar-sayfasi");

  for (const u of [ada, ece, yonetici]) await service.auth.admin.deleteUser(u.id);
  await browser.close();
  if (errors.length) {
    console.log("Konsol hataları:\n" + errors.join("\n"));
    process.exit(1);
  }
  console.log(`\n${step} adım geçti`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
