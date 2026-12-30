import { describe, expect, it } from "vitest";
import { forOthers, isObjectionable, REMOVED } from "@/lib/moderation/words";

describe("uygunsuz kelime filtresi", () => {
  it.each(["siktir git", "SİKTİR", "SIKTIR GIT", "s i k t i r", "orospu çocuğu", "0r0spu", "Orospuuu", "amına koyayım", "amina koyim", "AMK ya", "piç kurusu", "göt", "götveren", "yarrak", "pezevenk", "şerefsiz herif", "serefsiz"])("Türkçe: %s", (s) => {
    expect(isObjectionable(s)).toBe(true);
  });
  it.each(["fuck you", "FUUUCK", "f.u.c.k", "f u c k", "sh1t", "shit!", "b!tch", "@sshole", "a$$hole", "xxfuckxx", "motherfucker", "you cunt", "nigger", "faggots", "dick!", "kill yourself", "fu\u200bck"])("İngilizce: %s", (s) => {
    expect(isObjectionable(s)).toBe(true);
  });
  // Yanlış yakalama, normal bir kullanıcının meydan okuma başlatmasını ya da yemek adını engeller.
  it.each([
    "Sık sık su iç", "7 gün su hedefi", "Kilo verme yarışı!", "Suyu götür", "Götürü paket", "Sıkıştırma egzersizi", "Sıktırma", "Sıkma portakal suyu", "Resim: pic 1", "I got this", "Got milk?", "Shiitake mantarı", "Shitake noodles",
    "Tavuk memesi", "Tavuk göğsü ızgara", "Koç yumurtası", "Bok choy", "Spotted dick", "Cock-a-leekie soup", "Broccoli rape", "Cocktail", "Amina", "Amina Kovač", "Emine", "Amca", "Ananas", "Ananın mutfağı", "Kaşar peyniri", "Kaşarlı tost",
    "Classic assassin", "Scunthorpe", "Dickens", "Hancock", "Pasta 100 g", "5 gün 10000 adım", "Dyt. Deniz Kaya", "Dr. Işıl Şık", "Akşamları proteini artıralım.", "Snigger", "Grape", "Şit", "Sikke", "",
  ])("masum: %s", (s) => {
    expect(isObjectionable(s)).toBe(false);
  });
  it("başkasına gösterilirken uygunsuz metnin yerine işaret konur", () => {
    expect(forOthers("fuck")).toBe(REMOVED);
    expect(forOthers("Mercimek çorbası")).toBe("Mercimek çorbası");
    expect(forOthers(null)).toBeNull();
  });
});
