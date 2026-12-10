import { flush, OBSERVE } from "solid-js";
import { cleanup, configure } from "@solidjs/testing-library";
import { afterEach, expect, vi } from "vite-plus/test";

// In a browser, a mount runs, then the microtasks: Solid flushes, so the
// mount's effects and `onSettled` callbacks run before the user acts. A test
// reads the DOM in the same task as the render, so each `render` flushes after
// the mount, as the browser would.
vi.mock("@solidjs/testing-library", async (importOriginal) => {
  const original = await importOriginal<typeof import("@solidjs/testing-library")>();
  return {
    ...original,
    render: ((...args: Parameters<typeof original.render>) => {
      const result = original.render(...args);
      flush();
      return result;
    }) as typeof original.render,
  };
});

// In a browser, a user event's handlers run, then the microtasks: Solid
// flushes its writes before the next event. A test dispatches events in one
// task, so each event (fireEvent and user-event) flushes after its handlers,
// as the browser would. An `onSettled` callback can fire an event (a focus);
// a flush is not reentrant there, so that event's flush waits for a microtask.
configure({
  eventWrapper: (dispatch) => {
    const result = dispatch();
    try {
      flush();
    } catch (e) {
      if (!(e instanceof Error && e.message.startsWith("Cannot call flush() from inside"))) throw e;
      queueMicrotask(() => flush());
    }
    return result;
  },
});

// jsdom has no `window.scrollTo`; the router calls it after each navigation and
// jsdom prints "Not implemented". Scrolling has no effect in jsdom, so a no-op.
window.scrollTo = () => {};

// jsdom has no `window.matchMedia`. The default matches no query: a wide
// screen with a fine pointer. A test that needs a match stubs its own.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) satisfies MediaQueryList;

// Every Solid 2 dev diagnostic fails the test that raised it (#360): for
// example STRICT_READ_UNTRACKED (a signal read where it will not update) or
// REACTIVE_WRITE_IN_OWNED_SCOPE (a write inside a computation). The repair of
// each code is in node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md.
// Advisory `info` events are not findings.
const diagnostics: string[] = [];
OBSERVE?.diagnostics.subscribe((event) => {
  if (event.severity === "info") return;
  const where = event.ownerPath ? ` at ${event.ownerPath.join(" > ")}` : "";
  diagnostics.push(`${event.message}${where}`);
});

afterEach(() => {
  cleanup();
  // Under Stryker each mutant is a ternary, and the compiled mutants are not
  // the app's code, so the check is skipped there (#345).
  if ("__stryker__" in globalThis) {
    diagnostics.length = 0;
    return;
  }
  expect(diagnostics.splice(0), "Solid reported dev diagnostics").toEqual([]);
});
