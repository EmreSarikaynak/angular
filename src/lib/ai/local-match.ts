import type { AnalysisResult, FoodItem } from "../types";
import { nutrientsFromReference, REFERENCE_FOODS, type ReferenceFood } from "../nutrition/reference-foods";

/**
 * Yazıyla girilen kaydı, mevcut besin tablosuyla kesin olarak çözülebiliyorsa Gemini'ye göndermeden hesaplar.
 * Bilinçli olarak dar tutulmuştur: her parça "<miktar> g|ml <tablodaki ad>" (ya da "<ad> <miktar> g") olmalı ve ad
 * tabloda TEK bir kayda birebir karşılık gelmelidir. "2 yumurta", "bir tabak pilav" gibi tahmin gerektiren girdiler
 * yapay zekâya gider. Böylece doğruluk değişmez, yalnızca gereksiz çağrı ve kota harcaması önlenir.
 */

const norm = (s: string) =>
  s
    .toLocaleLowerCase("tr")
    .replace(/[()\/,.;:!?"']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const base = (s: string) => norm(s.replace(/\([^)]*\)/g, " "));

let index: Map<string, ReferenceFood | null> | null = null;
function nameIndex(): Map<string, ReferenceFood | null> {
  if (index) return index;
  index = new Map();
  const add = (name: string, f: ReferenceFood) => {
    if (!name) return;
    const cur = index!.get(name);
    // Aynı ad birden çok kayda gidiyorsa belirsizdir: eşleştirme yapılmaz.
    index!.set(name, cur === undefined || cur?.key === f.key ? f : null);
  };
  for (const f of REFERENCE_FOODS) {
    for (const n of [f.tr, f.en]) {
      add(norm(n), f);
      add(base(n), f);
    }
  }
  return index;
}

const NUM = String.raw`(\d{1,4}(?:[.,]\d{1,2})?)`;
const UNIT = String.raw`(g|gr|gram|grams|ml|mL)`;
const LEAD = new RegExp(String.raw`^${NUM}\s*${UNIT}\.?\s+(.+)$`, "i");
const TRAIL = new RegExp(String.raw`^(.+?)\s+${NUM}\s*${UNIT}\.?$`, "i");

/** Eşleşen her parça için tablo kaydı ve gramaj; herhangi bir parça çözülemezse null. */
export function parseLocalMeal(text: string): { food: ReferenceFood; grams: number; unit: "g" | "ml" }[] | null {
  const segs = text
    .split(/,|;|\+|\n| ve | and /i)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!segs.length || segs.length > 8) return null;
  const out: { food: ReferenceFood; grams: number; unit: "g" | "ml" }[] = [];
  for (const seg of segs) {
    let m = LEAD.exec(seg);
    let amount: string, unit: string, name: string;
    if (m) [, amount, unit, name] = m;
    else if ((m = TRAIL.exec(seg))) [, name, amount, unit] = m;
    else return null;
    const grams = Number(amount.replace(",", "."));
    if (!(grams > 0 && grams <= 3000)) return null;
    const food = nameIndex().get(norm(name));
    if (!food) return null;
    out.push({ food, grams, unit: unit.toLowerCase() === "ml" ? "ml" : "g" });
  }
  return out;
}

export function localAnalysis(text: string, lang: "tr" | "en"): AnalysisResult | null {
  const parsed = parseLocalMeal(text);
  if (!parsed) return null;
  const items: FoodItem[] = parsed.map(({ food, grams, unit }) => ({
    name: lang === "en" ? food.en : food.tr,
    quantity: grams,
    unit,
    grams,
    ...nutrientsFromReference(food, grams),
    confidence: 1,
    is_estimated: false,
    data_source: "reference",
    micros: null,
  }));
  return {
    is_food: true,
    dish_name: items.map((i) => i.name).slice(0, 3).join(", "),
    items,
    overall_confidence: 1,
    needs_clarification: false,
    clarification_question: null,
    notes: null,
  };
}
