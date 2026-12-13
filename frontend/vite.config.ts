import mdx from "@mdx-js/rollup";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { fileRoutes } from "filesystem-routing/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

// The ts-rs bindings (ADR-0010). Most are types only; `CommentHtmlPolicy.ts`
// is a runtime value (#126), so the bundler resolves the alias too.
const bindings = fileURLToPath(
	new URL("../backend/crates/services/web-server/bindings", import.meta.url),
);
const src = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig({
	// Start mode adds no `~` alias, so the config names it (ADR-0010 for the
	// bindings).
	resolve: { alias: { "~": src, "~backend-bindings": bindings } },
	// The HTTPS edge (root Caddyfile) proxies the pages to port 3000. SolidStart
	// set that port; start mode keeps Vite's default, 5173. `strictPort` makes a
	// busy port an error, not a silent move that the edge cannot reach.
	server: { port: 3000, strictPort: true },
	plugins: [
		// MDX compiles to JSX first; the Solid plugin then compiles that JSX, so
		// this plugin must run before it. The provider maps Markdown tags to
		// elements Solid can render (src/lib/mdxComponents.tsx).
		{
			enforce: "pre",
			...mdx({
				jsx: true,
				jsxImportSource: "@solidjs/web",
				providerImportSource: "~/lib/mdxComponents",
			}),
		},
		tailwindcss(),
		// Start mode: the plugin generates the entries from src/App.tsx and
		// src/Document.tsx, streams SSR, and serves the `"use server"` endpoint.
		// `nodeServer` writes dist/server/node.js, run with `node` (the `start`
		// script). `extensions` lets the Solid compiler take the MDX output.
		solid({
			ssr: true,
			serverFunctions: true,
			start: { nodeServer: true },
			extensions: [".mdx", ".md"],
		}),
		// The page routes under src/routes, read by src/router.ts.
		fileRoutes({ extensions: ["tsx", "mdx", "md"] }),
	],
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
				jsPlugins: ["./lint/playwright.js"],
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
	// ADR-0036: one format rule for Rust and TypeScript. Write every value, so a
	// change to an oxfmt default cannot break the rule.
	fmt: {
		useTabs: true,
		tabWidth: 2,
		printWidth: 100,
		trailingComma: "all",
		semi: true,
		singleQuote: false,
		overrides: [{ files: ["*.md", "*.mdx"], options: { useTabs: false } }],
	},
});
