import { expect, type Page } from "@playwright/test";

/**
 * Wait until the app has hydrated, so clicks reach live event handlers. The app
 * root sets `data-hydrated` on `<html>` in `onSettled` (`src/App.tsx`); the
 * server-rendered HTML does not carry it. Playwright's auto-wait checks only
 * that an element is visible and enabled, not that its handlers are attached.
 */
export async function waitForHydration(page: Page) {
  await expect(page.locator("html[data-hydrated]")).toBeAttached();
}
