import { describe, it, expect, vi, beforeAll } from "vite-plus/test";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { createSignal, flush, Show } from "solid-js";
import { createDraftGuard, createDraftScope, type DraftGuard } from "~/lib/createDraftGuard";
import { memoryRouter, stubDialogModal } from "~/lib/test-utils";
import {
  DraftGuardContext,
  DraftGuardProvider,
  DraftScopeContext,
  useDraftForm,
  useDraftGuard,
  type DraftForm,
  type DraftFormOptions,
} from "./DraftGuardContext";

// A write that a test settles by hand.
function deferredWrite<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const write = vi.fn(
    () =>
      new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      }),
  );
  return { write, resolve: (value: T) => resolve(value), reject: (e: unknown) => reject(e) };
}

/** A small test form on `useDraftForm`: one text field, Escape on the form. */
function renderDraftForm(
  options: Partial<DraftFormOptions<string | undefined>> & { cancels?: boolean } = {},
) {
  const { cancels = true, ...overrides } = options;
  const guard = createDraftGuard();
  const [open, setOpen] = createSignal(true);
  const [dirty, setDirty] = createSignal(true);
  const [rerun, setRerun] = createSignal(0);
  const scope = createDraftScope("panel");
  const { write, resolve, reject } = deferredWrite<string | undefined>();
  const close = vi.fn(() => setOpen(false));
  const onSaved = vi.fn();
  let form!: DraftForm;
  function Form() {
    form = useDraftForm({
      dirty: () => {
        rerun();
        return dirty();
      },
      close: () => (cancels ? close : undefined),
      write,
      fallbackError: "Could not save",
      onSaved,
      ...overrides,
    });
    return (
      <form ref={(el) => el.addEventListener("keydown", form.keydown)}>
        <input aria-label="Text" />
      </form>
    );
  }
  render(() => (
    <DraftGuardContext value={guard}>
      <DraftScopeContext value={scope}>
        <Show when={open()}>
          <Form />
        </Show>
      </DraftScopeContext>
    </DraftGuardContext>
  ));
  const input = () => screen.getByRole("textbox", { name: "Text" });
  return {
    guard,
    form,
    scope,
    open,
    setOpen,
    setDirty,
    setRerun,
    write,
    resolve,
    reject,
    close,
    onSaved,
    input,
  };
}

describe("useDraftForm (#270)", () => {
  it("reports its Draft and its write in the scope where it mounts; an unmount ends both", async () => {
    const { guard, form, scope, setDirty, setOpen, resolve } = renderDraftForm();
    expect(guard.hasDraftIn(scope)).toBe(true);
    setDirty(false);
    flush();
    expect(guard.hasDraftIn(scope)).toBe(false);

    const done = form.submit();
    flush();
    expect(form.pending()).toBe(true);
    expect(guard.busyIn(scope)).toBe(true);
    resolve("saved");
    flush();
    await done;
    expect(form.pending()).toBe(false);
    expect(guard.busyIn(scope)).toBe(false);

    void form.submit();
    setOpen(false);
    flush();
    expect(guard.busyIn()).toBe(false);
  });

  it("a Cancel with a Draft asks first; Discard runs the Cancel's step, and the unmount shows no notice", () => {
    const { guard, form, close, open } = renderDraftForm();
    form.cancel();
    flush();
    expect(guard.pending()).toBe(true);
    expect(close).not.toHaveBeenCalled();

    guard.confirmMove();
    flush();
    expect(close).toHaveBeenCalledOnce();
    expect(open()).toBe(false);
    expect(guard.hasDraft()).toBe(false);
    expect(guard.notice()).toBeUndefined();
  });

  it("a Cancel without a Draft runs the Cancel's step at once", () => {
    const { guard, form, close, setDirty } = renderDraftForm();
    setDirty(false);
    flush();
    form.cancel();
    flush();
    expect(close).toHaveBeenCalledOnce();
    expect(guard.pending()).toBe(false);
  });

  it("Escape is the Cancel: it asks first, and the form stops it", () => {
    const { guard, close, setDirty, input } = renderDraftForm();
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    try {
      expect(fireEvent.keyDown(input(), { key: "Escape" }), "default prevented").toBe(false);
      expect(guard.pending()).toBe(true);
      guard.cancelMove();
      flush();

      setDirty(false);
      flush();
      fireEvent.keyDown(input(), { key: "Escape" });
      expect(close).toHaveBeenCalledOnce();
      expect(outside, "a document listener does not hear it").not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", outside);
    }
  });

  it("a form without a Cancel ignores Escape, and still stops it", () => {
    const { guard, input } = renderDraftForm({ cancels: false });
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    try {
      expect(fireEvent.keyDown(input(), { key: "Escape" }), "default kept").toBe(true);
      expect(guard.pending()).toBe(false);
      expect(outside).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", outside);
    }
  });

  it("Escape does nothing while the write is in flight", () => {
    const { guard, form, close, input } = renderDraftForm();
    void form.submit();
    flush();
    expect(fireEvent.keyDown(input(), { key: "Escape" })).toBe(true);
    expect(guard.pending()).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it("an IME Escape is no Cancel: isComposing, and Safari's keyCode 229 (#251)", () => {
    const { guard, close, setDirty, input } = renderDraftForm();
    setDirty(false);
    flush();
    expect(fireEvent.keyDown(input(), { key: "Escape", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(input(), { key: "Escape", isComposing: false, keyCode: 229 })).toBe(
      true,
    );
    expect(close).not.toHaveBeenCalled();
    expect(guard.pending()).toBe(false);
  });

  it("the escape option names what Escape runs in place of the Cancel (#210)", () => {
    const other = vi.fn();
    const [useOther, setUseOther] = createSignal(true);
    const { guard, close, input } = renderDraftForm({
      escape: (cancel) => (useOther() ? other : cancel),
    });
    expect(fireEvent.keyDown(input(), { key: "Escape" }), "default prevented").toBe(false);
    expect(other).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();

    setUseOther(false);
    flush();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(guard.pending(), "the Cancel asks").toBe(true);
  });

  it("an escape option that returns no action leaves the Escape alone", () => {
    const { guard, input } = renderDraftForm({ escape: () => undefined });
    expect(fireEvent.keyDown(input(), { key: "Escape" })).toBe(true);
    expect(guard.pending()).toBe(false);
  });

  it("a write that ends after the form unmounts changes nothing in the form", async () => {
    const { form, setOpen, resolve, onSaved } = renderDraftForm();
    const done = form.submit();
    flush();
    setOpen(false);
    flush();
    resolve("saved");
    flush();
    await done;
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("a failed write shows its error and keeps the Draft", async () => {
    const { guard, form, reject, onSaved } = renderDraftForm();
    let done = form.submit();
    reject(new Error("The back-end refused it"));
    flush();
    await done;
    expect(form.error()).toBe("The back-end refused it");
    expect(guard.hasDraft()).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();

    done = form.submit();
    flush();
    expect(form.error(), "a new write clears the error").toBeNull();
    reject("not an Error");
    flush();
    await done;
    expect(form.error()).toBe("Could not save");
  });

  it("a saved write ends the Draft until the form is clean, then runs onSaved (#187)", async () => {
    const { guard, form, resolve, onSaved, setDirty, setRerun } = renderDraftForm();
    const done = form.submit();
    flush();
    resolve("saved");
    flush();
    await done;
    expect(onSaved).toHaveBeenCalledExactlyOnceWith("saved");
    expect(guard.hasDraft()).toBe(false);
    setRerun(1);
    flush();
    expect(guard.hasDraft(), "a re-run does not report it again").toBe(false);

    setDirty(false);
    flush();
    setDirty(true);
    flush();
    expect(guard.hasDraft(), "a new change has a Draft again").toBe(true);
  });

  it("a write that resolves to undefined is a saved write", async () => {
    const { guard, form, resolve, onSaved } = renderDraftForm();
    const done = form.submit();
    flush();
    resolve(undefined);
    flush();
    await done;
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(guard.hasDraft()).toBe(false);
    expect(form.error()).toBeNull();
  });
});

describe("DraftGuardProvider — a route move during a write (#214)", () => {
  beforeAll(stubDialogModal);

  it("does nothing and asks nothing; the beforeunload listener stays on", async () => {
    let guard!: DraftGuard;
    const { write, reject } = deferredWrite<void>();
    let form!: DraftForm;
    function Form() {
      guard = useDraftGuard();
      form = useDraftForm({ dirty: () => true, write, fallbackError: "Could not save" });
      return <a href="/about">About</a>;
    }
    const { Router } = memoryRouter([
      { path: "/", component: Form },
      { path: "/about", component: () => <h1>About page</h1> },
    ]);
    render(() => (
      <Router>{(props) => <DraftGuardProvider>{props.children}</DraftGuardProvider>}</Router>
    ));
    const user = userEvent.setup();
    const done = form.submit();
    flush();

    await user.click(screen.getByRole("link", { name: "About" }));
    expect(screen.queryByRole("heading", { name: "About page" })).toBeNull();
    expect(guard.pending(), "no question").toBe(false);
    const unload = new Event("beforeunload", { cancelable: true });
    fireEvent(window, unload);
    flush();
    expect(unload.defaultPrevented).toBe(true);

    // After the write, the same move asks: a failed write keeps the Draft.
    reject(new Error("The back-end refused it"));
    flush();
    await done;
    await user.click(screen.getByRole("link", { name: "About" }));
    expect(guard.pending()).toBe(true);
  });
});
