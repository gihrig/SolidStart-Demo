import { createRouter, memoryHistory, type RouteDefinition } from "@solidjs/router";
import { vi } from "vite-plus/test";

/**
 * jsdom has `HTMLDialogElement` but not its modal methods. This minimal stand-in
 * toggles the `open` attribute, the state a browser's `showModal` / `close` set,
 * and `close` fires the `close` event, as a browser does. `showModal` focuses
 * the `[autofocus]` element in the dialog, as a browser does (#278). Only
 * imported by test files.
 */
export function stubDialogModal() {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
    this.querySelector<HTMLElement>("[autofocus]")?.focus();
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

/**
 * Silence only the warnings that start with `prefix`, and return the spy so a
 * test can assert on them. Every other warning still reaches `console.warn`, so
 * the owner guard in `vitest-setup.ts` still sees Solid's warnings. A blanket
 * `mockImplementation(() => {})` would hide them. Only imported by test files.
 */
export function silenceWarn(prefix: string) {
  // `vi.spyOn` returns an existing spy as is, so `original` would be the spy
  // itself and a warning without the prefix would recurse without end.
  if (vi.isMockFunction(console.warn)) {
    throw new Error("silenceWarn: console.warn is already a spy; restore it first");
  }
  const original = console.warn;
  return vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    if (!(typeof args[0] === "string" && args[0].startsWith(prefix))) original(...args);
  });
}

/**
 * A router on an in-memory history at `path`, for a component test (Router 2:
 * `createRouter` with `memoryHistory`). Render it as `<Router />`, or pass a
 * root layout as its child: `<Router>{(props) => <Shell>{props.children}</Shell>}</Router>`.
 * The history moves with `history.set({ value: "/next" })`. Only imported by
 * test files.
 */
export function memoryRouter(routes: RouteDefinition[], path = "/") {
  const history = memoryHistory(path);
  return { Router: createRouter({ routes, history }), history };
}
