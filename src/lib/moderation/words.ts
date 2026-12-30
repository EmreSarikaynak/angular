/**
 * Başka kullanıcıların görebildiği metinler için uygunsuz kelime filtresi (Türkçe + İngilizce).
 * Saf mantık; sunucuda çalıştırılır (bkz. ./text.ts kullanan API uçları).
 *
 * Türkçede harf işaretleri anlamı değiştirir: "sık", "piç"/"pic", "göt"/"got", "götür" gibi masum kelimeler
 * yanlış yakalanmasın diye kısa kökler işaretli hâliyle ve TAM kelime olarak aranır; yalnızca karışma
 * ihtimali olmayan uzun kökler işaretsiz yazımıyla da yakalanır.
 */

/** Türkçe, harf işaretleri korunarak, tam kelime. */
const TR_EXACT = ["sik", "sikim", "sikimi", "sikime", "piç", "piçi", "piçler", "piçlik", "göt", "götü", "götün", "götüne", "götler", "götlek", "amk", "amq", "aq", "oç", "amına", "amını", "amcık"];
/** Türkçe, harf işaretleri korunarak, kelime başı. */
const TR_PREFIX = ["siktir", "sikti", "sikey", "siker", "sikiş", "sikik", "sikme", "götver", "puşt", "taşşak", "taşak", "amcık"];
/** İşaretsiz (ASCII) yazımı da karışmayan kökler, kelime başı. */
const FOLDED_PREFIX = ["orospu", "orosbu", "oruspu", "yarrak", "yarrag", "dalyarak", "amcik", "pezeven", "kaltak", "kahpe", "gavat", "yavsak", "serefsiz", "ibne", "fahise", "porno", "tecavuz", "gotveren", "tassak",
  "fuck", "motherfuck", "nigger", "faggot", "bitch", "cunt", "asshole", "arsehole", "whore", "dickhead", "bullshit", "cocksuck", "blowjob", "pedophil", "paedophil", "rapist", "shithead"];
/** İngilizce kısa kelimeler, tam kelime. */
const EN_EXACT = ["shit", "shits", "shitty", "dick", "dicks", "cock", "cocks", "slut", "sluts", "slutty", "nigga", "niggas", "fag", "fags", "twat", "twats", "pussy", "pussies", "bastard", "bastards", "wanker", "wankers", "porn", "rape", "kike", "kikes", "tranny", "retard", "retards", "retarded", "penis", "vagina", "jizz", "tits", "kys"];
/** Bitişik yazılsa da (ör. "xxfuckxx") yakalanan kökler. */
const ANYWHERE = ["fuck", "orospu", "yarrak", "amcik"];
/** Büyük harfle ve işaretsiz yazım için ("SIKTIR"): "ı" içermeyen hâliyle, kelime başı. ("sıktırma" yakalanmaz.) */
const PLAIN_PREFIX = ["siktir"];
/** Kelime kelime bakınca yanlış yakalanacak masum ifadeler (yemek adları). */
const ALLOWED = ["spotted dick", "cock a leekie", "broccoli rape"];
/** Birden çok kelimeden oluşan, işaretsiz aranan ifadeler. */
const PHRASES = ["amina koy", "amina kod", "ananin am", "kill yourself"];

const LEET: Record<string, string> = { "@": "a", "4": "a", "3": "e", "1": "i", "!": "i", "0": "o", $: "s", "5": "s", "7": "t" };

const fold = (s: string) =>
  s
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
/** Art arda gelen aynı harfleri teke indirir: "fuuuck" → "fuck", "yarrak" → "yarak". */
const squeeze = (s: string) => s.replace(/(.)\1+/gu, "$1");
/** Görünmez karakterleri atar, rakam/simge taklitlerini harfe çevirir (yalnızca harf içeren kelimelerde). */
const unleet = (w: string) => (/\p{L}/u.test(w) ? w.replace(/[@431!0$57]/g, (c) => LEET[c] ?? c) : w);

function tokens(lower: string): string[] {
  const raw = lower.split(/[^\p{L}\p{N}@$!]+/u).filter(Boolean);
  const out = [...raw];
  // "s i k t i r", "f.u.c.k": tek harflerden oluşan diziler birleştirilerek de denenir.
  let run = "";
  for (const w of [...raw, "  "]) {
    if ([...w].length === 1) run += w;
    else {
      if ([...run].length >= 3) out.push(run);
      run = "";
    }
  }
  return out.map((w) => unleet(w.replace(/^!+|!+$/g, "")).replace(/[@$!]+/g, "")).filter(Boolean);
}

const sq = (list: string[]) => list.map(squeeze);
const S = { trExact: new Set(sq(TR_EXACT)), trPrefix: sq(TR_PREFIX), folded: sq(FOLDED_PREFIX), enExact: new Set(sq(EN_EXACT)), any: sq(ANYWHERE) };

/** Metin, başka kullanıcılara gösterilemeyecek bir kelime içeriyor mu? */
export function isObjectionable(text: string | null | undefined): boolean {
  if (!text) return false;
  const clean = text.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "");
  const tr = clean.toLocaleLowerCase("tr");
  // "I" harfi Türkçede "ı", İngilizcede "i" olur; ASCII kökler iki okunuşta da denenir.
  const en = clean.toLowerCase();
  let folded = ` ${fold(en).replace(/[^\p{L}\p{N}@$!.*_-]+/gu, " ").trim()} `;
  for (const a of ALLOWED) folded = folded.replace(new RegExp(` ${a.replaceAll(" ", "[ -]+")} `, "g"), " ");
  const spaced = ` ${folded.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  if (PHRASES.some((p) => spaced.includes(` ${p}`))) return true;

  for (const w of tokens(tr).map(squeeze)) {
    if (S.trExact.has(w) || S.trPrefix.some((p) => w.startsWith(p))) return true;
  }
  if (tokens(en).some((w) => PLAIN_PREFIX.some((p) => squeeze(w).startsWith(p)))) return true;
  for (const w of tokens(folded).map(squeeze)) {
    if (S.enExact.has(w) || S.folded.some((p) => w.startsWith(p)) || S.any.some((p) => w.includes(p))) return true;
  }
  return false;
}

/** Yönetici kaldırdığında ya da filtreye takıldığında içeriğin yerine geçen işaret. */
export const REMOVED = "•••";

/** Başka kullanıcıya gösterilecek metin: uygunsuzsa yerine işaret konur (filtre öncesi kayıtlar ve doğrudan yazımlar için). */
export function forOthers(text: string): string;
export function forOthers(text: string | null | undefined): string | null;
export function forOthers(text: string | null | undefined): string | null {
  if (text == null) return null;
  return isObjectionable(text) ? REMOVED : text;
}
