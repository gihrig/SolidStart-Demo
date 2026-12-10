// Rule tests for the local Playwright lint plugin (#363). Each rule gets valid
// and invalid cases; `scripts/test-lint.test.sh` proves the wiring in
// `vp check`.
import { describe, it } from "vite-plus/test";
import { RuleTester } from "vite-plus/lint/plugins-dev";
import playwright from "./playwright.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { sourceType: "module" } });
const rules = playwright.rules;

tester.run("no-wait-for-timeout", rules["no-wait-for-timeout"], {
  valid: [
    'await page.waitForURL("/");',
    "await page.waitForLoadState();",
    "await timer.waitForTimeout(100);",
  ],
  invalid: [
    {
      code: "await page.waitForTimeout(100);",
      errors: [{ messageId: "noWaitForTimeout" }],
    },
    {
      code: "await this.page.waitForTimeout(100);",
      errors: [{ messageId: "noWaitForTimeout" }],
    },
    {
      code: "await popupPage.waitForTimeout(100);",
      errors: [{ messageId: "noWaitForTimeout" }],
    },
    {
      code: "await frame.waitForTimeout(100);",
      errors: [{ messageId: "noWaitForTimeout" }],
    },
    {
      code: "await page[`waitForTimeout`](100);",
      errors: [{ messageId: "noWaitForTimeout" }],
    },
  ],
});

tester.run("no-networkidle", rules["no-networkidle"], {
  valid: [
    'await page.waitForLoadState("load");',
    'await page.goto("/", { waitUntil: "load" });',
    'await page.goto("networkidle");',
    'await page.click("x", { waitUntil: "networkidle" });',
  ],
  invalid: [
    {
      code: 'await page.waitForLoadState("networkidle");',
      errors: [{ messageId: "noNetworkidle" }],
    },
    {
      code: "await page.waitForLoadState(`networkidle`);",
      errors: [{ messageId: "noNetworkidle" }],
    },
    {
      code: 'await page.goto("/", { waitUntil: "networkidle" });',
      errors: [{ messageId: "noNetworkidle" }],
    },
    {
      code: 'await page.waitForURL("/x", { waitUntil: "networkidle" });',
      errors: [{ messageId: "noNetworkidle" }],
    },
    // These 3 methods take their options as the first argument.
    {
      code: 'await page.reload({ waitUntil: "networkidle" });',
      errors: [{ messageId: "noNetworkidle" }],
    },
    {
      code: 'await page.goBack({ waitUntil: "networkidle" });',
      errors: [{ messageId: "noNetworkidle" }],
    },
    {
      code: 'await page.goForward({ waitUntil: "networkidle" });',
      errors: [{ messageId: "noNetworkidle" }],
    },
  ],
});

tester.run("no-focused-test", rules["no-focused-test"], {
  valid: [
    'test("a", async () => { expect(1).toBe(1); });',
    'test.describe("group", () => {});',
    'test.describe.configure({ mode: "serial" });',
    'it.only("a", () => {});',
    "list.only();",
  ],
  invalid: [
    {
      code: 'test.only("a", async () => {});',
      errors: [{ messageId: "noFocusedTest", column: 5 }],
    },
    {
      code: 'test.describe.only("group", () => {});',
      errors: [{ messageId: "noFocusedTest" }],
    },
    {
      code: 'test["only"]("a", async () => {});',
      errors: [{ messageId: "noFocusedTest" }],
    },
    {
      code: 'test[`only`]("a", async () => {});',
      errors: [{ messageId: "noFocusedTest" }],
    },
  ],
});

tester.run("no-skipped-test", rules["no-skipped-test"], {
  valid: [
    'test("a", async () => {});',
    'test.describe("group", () => {});',
    // As upstream by default: `.fixme` is allowed.
    'test.fixme("a", async () => {});',
    'it.skip("a", () => {});',
    "list.skip();",
  ],
  invalid: [
    {
      code: 'test.skip("a", async () => {});',
      errors: [{ messageId: "noSkippedTest", data: { annotation: "skip" } }],
    },
    {
      code: 'test.describe.skip("group", () => {});',
      errors: [{ messageId: "noSkippedTest" }],
    },
    {
      code: 'test("a", async () => { test.skip(); });',
      errors: [{ messageId: "noSkippedTest" }],
    },
    {
      code: 'test("a", async ({ browserName }) => { test.skip(browserName === "webkit", "x"); });',
      errors: [{ messageId: "noSkippedTest" }],
    },
  ],
});

tester.run("expect-expect", rules["expect-expect"], {
  valid: [
    'test("a", async ({ page }) => { await expect(page).toHaveURL("/"); });',
    'test("a", async () => { await expect.poll(() => 1).toBe(1); });',
    'test("a", async () => { expect.soft(1).toBe(1); });',
    'test("a", async () => { expect(1).not.toBe(2); });',
    'test("a", async () => { await expect(Promise.resolve(1)).resolves.toBe(1); });',
    'test("a", async () => { [1].forEach((n) => { expect(n).toBe(1); }); });',
    'test.only("a", async () => { expect(1).toBe(1); });',
    'test.fixme("a", async () => { expect(1).toBe(1); });',
    'test.describe("group", () => { test("a", () => { expect(1).toBe(1); }); });',
    'test.beforeEach(async ({ page }) => { await page.goto("/"); });',
    'test.describe.configure({ mode: "serial" });',
    'test("a", async ({ browserName }) => { test.skip(browserName === "webkit"); expect(1).toBe(1); });',
    'it("a", () => {});',
    // As upstream: a call with fewer than 2 arguments is config, not a test.
    "test(async () => {});",
  ],
  invalid: [
    {
      code: 'test("a", async ({ page }) => { await page.goto("/"); });',
      errors: [{ messageId: "noAssertions", column: 0 }],
    },
    {
      code: 'test.skip("a", async () => {});',
      errors: [{ messageId: "noAssertions" }],
    },
    // As upstream: an `expect` counts only with a called matcher.
    {
      code: 'test("a", async () => { expect(1); });',
      errors: [{ messageId: "noAssertions" }],
    },
    {
      code: 'test("a", async () => { expect(1).toBe; });',
      errors: [{ messageId: "noAssertions" }],
    },
    {
      code: 'test("a", async () => { expect.objectContaining({}); });',
      errors: [{ messageId: "noAssertions" }],
    },
    {
      // Only `expect` calls in the test body count, as upstream by default.
      code: 'const check = () => expect(1).toBe(1);\ntest("a", async () => { check(); });',
      errors: [{ messageId: "noAssertions", line: 2 }],
    },
    {
      code: 'test.describe("group", () => { test("a", () => {}); test("b", () => { expect(1).toBe(1); }); });',
      errors: [{ messageId: "noAssertions", column: 31 }],
    },
  ],
});
