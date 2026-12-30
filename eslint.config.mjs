import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Uygulama istemci önceliklidir: yerel depolama ve ağdan gelen veriler bileşen
      // bağlandıktan sonra duruma yazılır; bu kural o deseni yasakladığı için kapalı.
      "react-hooks/set-state-in-effect": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/sw.js",
    "android/**",
    "ios/**",
    "capacitor/**",
    "capacitor.config.ts",
    "scripts/**",
    "tests/**",
    // Ekran görüntüsü betikleri (Node; uygulama kodu değil).
    "store/**",
  ]),
]);

export default eslintConfig;
