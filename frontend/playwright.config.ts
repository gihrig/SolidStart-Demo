import { defineConfig, devices } from "@playwright/test";

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// import dotenv from 'dotenv';
// import path from 'path';
// dotenv.config({ path: path.resolve(__dirname, '.env') });

/** The spec that changes seeded Like counts; only the `live` project runs it (#129). */
const LIVE_SPEC = /live\.spec\.ts$/;

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
	testDir: "./e2e",
	/* Run tests in files in parallel */
	fullyParallel: true,
	/* Fail the build on CI if you accidentally left test.only in the source code. */
	forbidOnly: !!process.env.CI,
	/* Retry on CI only */
	retries: process.env.CI ? 2 : 0,
	/* Opt out of parallel tests on CI. */
	workers: process.env.CI ? 1 : undefined,
	/* Reporter to use. See https://playwright.dev/docs/test-reporters */
	reporter: [
		[
			"html",
			{
				outputFolder: "./reports/playwright-report",
				open: "on-failure", // 'always', 'on-failure', or 'never'
			},
		],
	],
	// Move test artifacts (screenshots, videos, traces, etc.)
	outputDir: "./reports/playwright-test-results",
	/* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
	use: {
		/* Base URL to use in actions like `await page.goto('')`. The HTTPS edge
       (ADR-0034) serves the app and routes /api and /ws to the back-end. */
		baseURL: "https://localhost:3443",
		/* The edge signs with Caddy's local CA, which the browsers do not trust. */
		ignoreHTTPSErrors: true,

		/* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
		trace: "on-first-retry",
	},

	/* Configure projects for major browsers */
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
			testIgnore: LIVE_SPEC,
		},

		{
			name: "firefox",
			use: {
				...devices["Desktop Firefox"],
				/* Do not import the CAs that macOS trusts. After `cgs caddy:trust`, the CA of
           another checkout has the same name but another key, and Firefox then
           fails with SEC_ERROR_UNKNOWN in spite of `ignoreHTTPSErrors` (#444). */
				launchOptions: { firefoxUserPrefs: { "security.enterprise_roots.enabled": false } },
			},
			testIgnore: LIVE_SPEC,
		},

		{
			name: "webkit",
			use: { ...devices["Desktop Safari"] },
			testIgnore: LIVE_SPEC,
		},

		/* The two-client live test changes seeded counts (#129), so it runs once,
       after every seed-count check in the browser projects has finished. */
		{
			name: "live",
			use: { ...devices["Desktop Chrome"] },
			testMatch: LIVE_SPEC,
			dependencies: ["chromium", "firefox", "webkit"],
		},

		/* Test against mobile viewports. */
		// {
		//   name: 'Mobile Chrome',
		//   use: { ...devices['Pixel 5'] },
		// },
		// {
		//   name: 'Mobile Safari',
		//   use: { ...devices['iPhone 12'] },
		// },

		/* Test against branded browsers. */
		// {
		//   name: 'Microsoft Edge',
		//   use: { ...devices['Desktop Edge'], channel: 'msedge' },
		// },
		// {
		//   name: 'Google Chrome',
		//   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
		// },
	],

	/* Run your local dev server before starting the tests */
	// webServer: {
	//   command: 'npm run start',
	//   url: 'http://localhost:3000',
	//   reuseExistingServer: !process.env.CI,
	// },
});
