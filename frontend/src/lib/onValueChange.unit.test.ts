import { describe, it, expect, vi } from "vite-plus/test";
import { createRoot, createSignal, flush } from "solid-js";
import { onValueChange } from "./onValueChange";

function setup(initial: number | undefined) {
  const fn = vi.fn();
  return createRoot((dispose) => {
    const [id, setId] = createSignal<number | undefined>(initial);
    onValueChange(id, fn);
    return { fn, setId, dispose };
  });
}

describe("onValueChange", () => {
  it("does not run for the first value", () => {
    const { fn, dispose } = setup(1);
    flush();
    expect(fn).not.toHaveBeenCalled();
    dispose();
  });

  it("runs once for each change to a new value", () => {
    const { fn, setId, dispose } = setup(1);
    flush();
    setId(2);
    flush();
    expect(fn).toHaveBeenCalledOnce();
    setId(undefined);
    flush();
    expect(fn).toHaveBeenCalledTimes(2);
    dispose();
  });

  it("does not run when the value is written again unchanged", () => {
    const { fn, setId, dispose } = setup(1);
    flush();
    setId(1);
    flush();
    expect(fn).not.toHaveBeenCalled();
    dispose();
  });
});
