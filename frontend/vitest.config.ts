import { defineConfig } from "vite-plus";
import solid from "vite-plugin-solid";
import path from "path";

export default defineConfig({
  plugins: [
    solid({
      extensions: [".tsx", ".ts", ".jsx", ".js"],
      ssr: false,
    }),
  ],
  resolve: {
    alias: {
      "~": path.resolve(import.meta.dirname, "./src"),
      "~backend-bindings": path.resolve(
        import.meta.dirname,
        "../backend/crates/services/web-server/bindings",
      ),
    },
    conditions: ["browser", "development"],
    dedupe: ["solid-js"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["vitest-setup.ts"],
    pool: "forks",
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.{idea,git,cache,output,temp}/**",
      "**/{e2e,tests-e2e}/**",
      // Stryker's inPlace backups: copies of src/ whose tests would run against
      // a second copy of each module and break Solid context (#345).
      "**/.stryker-tmp/**",
    ],
    server: {
      deps: {
        inline: [/solid-js/, /@solidjs\//],
      },
    },
  },
});
