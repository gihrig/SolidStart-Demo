import mdx from "@mdx-js/rollup";
import { solidStart } from "@solidjs/start/config";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

// The ts-rs bindings (ADR-0010). Most are types only; `CommentHtmlPolicy.ts`
// is a runtime value (#126), so the bundler resolves the alias too.
const bindings = fileURLToPath(
  new URL("../backend/crates/services/web-server/bindings", import.meta.url),
);

export default defineConfig({
  resolve: { alias: { "~backend-bindings": bindings } },
  plugins: [
    // MDX compiles to JSX first; SolidStart's Solid plugin then compiles that
    // JSX, so this plugin must run before it. The provider maps Markdown tags to
    // elements Solid can render (src/lib/mdxComponents.tsx).
    {
      enforce: "pre",
      ...mdx({
        jsx: true,
        jsxImportSource: "solid-js",
        providerImportSource: "~/lib/mdxComponents",
      }),
    },
    tailwindcss(),
    solidStart({ extensions: ["mdx", "md"] }),
    nitro(),
  ],
  // Nitro's Node preset: `vite build` writes a standalone server to
  // .output/server/index.mjs, run with `node` (the `start` script).
  nitro: { preset: "node-server" },
  staged: {
    "*": "vp check --fix",
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    // Test-hygiene rules (#335, ADR-0035): blocking at `error` in the local
    // edit, pre-commit and PR CI tiers.
    overrides: [
      {
        files: ["src/**/*.test.ts", "src/**/*.test.tsx"],
        plugins: ["vitest"],
        rules: {
          "vitest/expect-expect": "error",
          "vitest/no-disabled-tests": "error",
          "vitest/no-focused-tests": "error",
          "vitest/no-identical-title": "error",
          "vitest/no-conditional-expect": "error",
          // The plugin turns these on as warnings; #335 did not adopt them.
          // `valid-expect` is also wrong for Vitest: its `expect` takes a
          // message as the second argument.
          "vitest/valid-expect": "off",
          "vitest/require-mock-type-parameters": "off",
          "vitest/require-to-throw-message": "off",
        },
      },
      {
        files: ["e2e/**/*.ts"],
        jsPlugins: ["eslint-plugin-playwright"],
        rules: {
          "playwright/expect-expect": "error",
          "playwright/no-skipped-test": "error",
          "playwright/no-focused-test": "error",
          "playwright/no-wait-for-timeout": "error",
          "playwright/no-networkidle": "error",
        },
      },
    ],
  },
  fmt: {},
});
