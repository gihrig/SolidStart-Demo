import { defineConfig } from "vite-plus";

export default defineConfig({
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
