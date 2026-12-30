import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
const read = (p: string) => readFileSync(p, "utf8");

/** Yeni bir yapay zekâ ucu eklenirse onay denetimini atlayamasın. */
describe("Gemini çağıran her yol açık onayı denetler", () => {
  const callers = files("src").filter((p) => /\.tsx?$/.test(p) && /\bgenerate\b[^;]*from "[^"]*gemini"/.test(read(p)));
  it("Gemini istemcisini yalnızca bilinen dosyalar kullanır", () => {
    expect(callers.length).toBeGreaterThan(2);
    for (const p of callers) {
      const src = read(p);
      // Yönetici bağlantı testi kullanıcı verisi göndermez (yalnızca "ping").
      if (p.includes("admin")) expect(src).toContain('"ping"');
      else expect(src, p).toMatch(/guardAi\(/);
    }
  });
  it("her /api/ai ucu guardAi ya da runStructured kullanır", () => {
    const routes = files("src/app/api/ai").filter((p) => p.endsWith("route.ts"));
    expect(routes.length).toBeGreaterThanOrEqual(8);
    for (const p of routes) expect(read(p), p).toMatch(/guardAi\(|runStructured\(/);
  });
  it("guardAi onayı kota ve önbellekten önce denetler", () => {
    const src = read("src/lib/ai/guard.ts");
    const body = src.slice(src.indexOf("export async function guardAi"));
    expect(body.indexOf("activeAiConsent(")).toBeGreaterThan(0);
    expect(body.indexOf("activeAiConsent(")).toBeLessThan(body.indexOf("user_limits"));
  });
});
