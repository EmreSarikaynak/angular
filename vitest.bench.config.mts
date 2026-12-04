import { defineConfig } from "vitest/config";
import path from "node:path";

/** Gerçek Gemini API'siyle çalışan, YALNIZCA sentetik/herkese açık görsellerle kullanılan ölçüm testleri. `npm test` bunları çalıştırmaz. */
export default defineConfig({
  test: { include: ["tests/bench/**/*.bench.test.ts"], environment: "node", testTimeout: 600_000 },
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "tests/unit/server-only.ts") } },
});
