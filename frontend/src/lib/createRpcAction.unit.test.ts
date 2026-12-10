import { describe, it, expect } from "vite-plus/test";
import { createRoot, flush } from "solid-js";
import { createRpcAction } from "./createRpcAction";

// A promise whose resolution we control, to observe `pending` mid-flight.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// The action is made under an owner, as in a component. Its `run` is called
// outside that owner, as from an event handler: Solid 2 rejects a write in a
// component body. A read after a write sees it only after `flush()`.
function setup<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  opts?: { fallbackError?: string },
) {
  return createRoot((dispose) => ({ action: createRpcAction(fn, opts), dispose }));
}

describe("createRpcAction", () => {
  it("passes the successful result of the wrapped fn through run()", async () => {
    const { action, dispose } = setup(async (n: number) => n * 2);
    const result = await action.run(3);
    flush();
    expect(result).toBe(6);
    expect(action.error()).toBeNull();
    dispose();
  });

  it("toggles pending false → true → false across the async lifecycle", async () => {
    const d = deferred<string>();
    const { action, dispose } = setup(() => d.promise);
    expect(action.pending()).toBe(false);

    const run = action.run(undefined);
    flush();
    expect(action.pending()).toBe(true);

    d.resolve("ok");
    await run;
    flush();
    expect(action.pending()).toBe(false);
    dispose();
  });

  it("captures an Error's message and returns undefined on failure", async () => {
    const { action, dispose } = setup(async () => {
      throw new Error("boom");
    });
    const result = await action.run(undefined);
    flush();
    expect(result).toBeUndefined();
    expect(action.error()).toBe("boom");
    expect(action.pending()).toBe(false);
    dispose();
  });

  it("falls back to opts.fallbackError when a non-Error is thrown", async () => {
    const { action, dispose } = setup(
      async () => {
        throw "not an error object";
      },
      { fallbackError: "Custom fallback" },
    );
    await action.run(undefined);
    flush();
    expect(action.error()).toBe("Custom fallback");
    dispose();
  });

  it("clears pending in finally even when the wrapped fn throws", async () => {
    const d = deferred<never>();
    const { action, dispose } = setup(() => d.promise);
    const run = action.run(undefined);
    flush();
    expect(action.pending()).toBe(true);

    d.reject(new Error("late failure"));
    await run;
    flush();
    expect(action.pending()).toBe(false);
    expect(action.error()).toBe("late failure");
    dispose();
  });

  it("clears a prior error at the start of the next run", async () => {
    let shouldThrow = true;
    const { action, dispose } = setup(async () => {
      if (shouldThrow) throw new Error("first failure");
      return "recovered";
    });

    await action.run(undefined);
    flush();
    expect(action.error()).toBe("first failure");

    shouldThrow = false;
    const result = await action.run(undefined);
    flush();
    expect(result).toBe("recovered");
    expect(action.error()).toBeNull();
    dispose();
  });

  it("reset() clears a prior error without a run (a reopened dialog, #128)", async () => {
    const { action, dispose } = setup(async () => {
      throw new Error("stale failure");
    });

    await action.run(undefined);
    flush();
    expect(action.error()).toBe("stale failure");

    action.reset();
    flush();
    expect(action.error()).toBeNull();
    dispose();
  });
});
