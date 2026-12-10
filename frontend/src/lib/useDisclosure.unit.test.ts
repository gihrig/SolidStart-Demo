import { describe, test, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import { createRoot, createSignal, flush } from "solid-js";
import { useDisclosure } from "./useDisclosure";

// Mirror the useIsMobile test double: useDisclosure reads the viewport through it.
function mockMatchMedia(matches: boolean) {
  const mql = {
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  window.matchMedia = vi.fn().mockReturnValue(mql) as unknown as typeof window.matchMedia;
  return mql;
}

function pressEscape() {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

function clickOn(el: Element) {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  flush();
}

describe("useDisclosure", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("starts closed", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    expect(d.open()).toBe(false);
    expect(d.triggerProps["aria-expanded"]).toBe("false");
    dispose();
  });

  test("toggle flips open and the trigger's aria-expanded", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    d.toggle();
    flush();
    expect(d.open()).toBe(true);
    expect(d.triggerProps["aria-expanded"]).toBe("true");
    d.toggle();
    flush();
    expect(d.open()).toBe(false);
    expect(d.triggerProps["aria-expanded"]).toBe("false");
    dispose();
  });

  test("triggerProps.onClick toggles open", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    d.triggerProps.onClick();
    flush();
    expect(d.open()).toBe(true);
    dispose();
  });

  test("aria-controls matches panelProps.id (linked to the passed id)", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "jedi-profile-menu" });
      return { d, dispose };
    });
    flush();
    expect(d.panelProps.id).toBe("jedi-profile-menu");
    expect(d.triggerProps["aria-controls"]).toBe("jedi-profile-menu");
    dispose();
  });

  test("drawer mode: inert only when mobile and closed", () => {
    mockMatchMedia(true); // mobile viewport
    let dispose!: () => void;
    let d!: ReturnType<typeof useDisclosure>;
    createRoot((dp) => {
      dispose = dp;
      d = useDisclosure({ id: "d" }); // mode defaults to "drawer"
    });
    flush();
    // useIsMobile reconciles to mql.matches in onSettled, on the first flush.
    expect(d.panelProps.inert).toBe(true);
    d.toggle();
    flush();
    expect(d.panelProps.inert).toBe(false); // open panels are never inert
    dispose();
  });

  test("drawer mode: never inert on desktop regardless of open state", () => {
    mockMatchMedia(false); // desktop viewport
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d", mode: "drawer" });
      return { d, dispose };
    });
    flush();
    expect(d.panelProps.inert).toBe(false);
    d.toggle();
    flush();
    expect(d.panelProps.inert).toBe(false);
    dispose();
  });

  test("popup mode: inert whenever closed, on every viewport", () => {
    mockMatchMedia(false); // desktop — popup ignores the viewport
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d", mode: "popup" });
      return { d, dispose };
    });
    flush();
    expect(d.panelProps.inert).toBe(true); // closed → inert even on desktop
    d.toggle();
    flush();
    expect(d.panelProps.inert).toBe(false); // open → not inert
    dispose();
  });

  test("Escape closes an open disclosure (dismiss wiring)", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    d.toggle();
    flush();
    expect(d.open()).toBe(true);
    pressEscape();
    flush();
    expect(d.open()).toBe(false);
    dispose();
  });

  test("Escape is ignored while already closed", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    pressEscape();
    flush();
    expect(d.open()).toBe(false);
    dispose();
  });

  test("dismissWhen gate suppresses dismiss while its guard is false", () => {
    mockMatchMedia(false);
    const [guardOpen, setGuardOpen] = createSignal(true);
    const { d, dispose } = createRoot((dispose) => {
      // e.g. an outer menu that must stay open while its own nested menu is open.
      const d = useDisclosure({ id: "d", dismissWhen: () => !guardOpen() });
      return { d, dispose };
    });
    flush();
    d.toggle();
    flush();
    expect(d.open()).toBe(true);

    pressEscape(); // guard is false (guardOpen true) → nav stays open
    flush();
    expect(d.open()).toBe(true);
    flush();

    setGuardOpen(false); // guard now true → Escape dismisses
    flush();
    pressEscape();
    flush();
    expect(d.open()).toBe(false);
    dispose();
  });

  test("ref option: a click outside the boundary dismisses, inside does not", () => {
    mockMatchMedia(false);
    const boundary = document.createElement("div");
    const inside = document.createElement("button");
    boundary.appendChild(inside);
    flush();
    const outside = document.createElement("div");
    document.body.append(boundary, outside);

    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d", ref: () => boundary });
      return { d, dispose };
    });
    flush();
    d.toggle();
    flush();
    expect(d.open()).toBe(true);

    clickOn(inside); // inside the boundary → stays open
    flush();
    expect(d.open()).toBe(true);
    flush();

    clickOn(outside); // outside the boundary → dismiss
    flush();
    expect(d.open()).toBe(false);
    dispose();

    boundary.remove();
    flush();
    outside.remove();
    flush();
  });

  test("close closes an open disclosure and leaves a closed one closed", () => {
    mockMatchMedia(false);
    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    d.toggle();
    flush();
    d.close();
    flush();
    expect(d.open()).toBe(false);
    d.close();
    flush();
    expect(d.open()).toBe(false);
    dispose();
  });

  // The Profile menu and the Site menu opt in to the #248 focus rules.
  describe("focus rules (opt-in, #248)", () => {
    let boundary: HTMLDivElement;
    let trigger: HTMLButtonElement;
    let first: HTMLButtonElement;
    let outside: HTMLButtonElement;

    beforeEach(() => {
      boundary = document.createElement("div");
      trigger = document.createElement("button");
      first = document.createElement("button");
      outside = document.createElement("button");
      boundary.append(trigger, first);
      flush();
      document.body.append(boundary, outside);
    });

    afterEach(() => {
      boundary.remove();
      flush();
      outside.remove();
      flush();
    });

    test("initialFocus: the element takes focus when the disclosure opens", () => {
      mockMatchMedia(false);
      // The effect starts on the first flush, as a click comes after mount.
      const [d, dispose] = createRoot((dp) => [
        useDisclosure({ id: "d", initialFocus: () => first }),
        dp,
      ]);
      flush();
      trigger.focus();
      flush();
      d.toggle();
      flush();
      expect(document.activeElement).toBe(first);
      trigger.focus();
      flush();
      d.toggle();
      flush();
      expect(document.activeElement, "a close moves no focus").toBe(trigger);
      dispose();
    });

    test("returnFocus: Escape closes, and the element takes focus", () => {
      mockMatchMedia(false);
      const { d, dispose } = createRoot((dispose) => {
        const d = useDisclosure({ id: "d", ref: () => boundary, returnFocus: () => trigger });
        return { d, dispose };
      });
      flush();
      d.toggle();
      flush();
      first.focus();
      flush();
      pressEscape();
      flush();
      expect(d.open()).toBe(false);
      expect(document.activeElement).toBe(trigger);
      dispose();
    });

    test("returnFocus: a click outside moves no focus", () => {
      mockMatchMedia(false);
      const { d, dispose } = createRoot((dispose) => {
        const d = useDisclosure({ id: "d", ref: () => boundary, returnFocus: () => trigger });
        return { d, dispose };
      });
      flush();
      d.toggle();
      flush();
      outside.focus();
      flush();
      clickOn(outside);
      flush();
      expect(d.open()).toBe(false);
      expect(document.activeElement).toBe(outside);
      dispose();
    });

    test("closeOnFocusOut: focus outside the ref closes; focus inside does not", () => {
      mockMatchMedia(false);
      const { d, dispose } = createRoot((dispose) => {
        const d = useDisclosure({ id: "d", ref: () => boundary, closeOnFocusOut: true });
        return { d, dispose };
      });
      flush();
      d.toggle();
      flush();
      first.focus();
      flush();
      trigger.focus();
      flush();
      expect(d.open()).toBe(true);
      outside.focus();
      flush();
      expect(d.open()).toBe(false);
      dispose();
    });

    test("without closeOnFocusOut, focus outside the ref does not close", () => {
      mockMatchMedia(false);
      const { d, dispose } = createRoot((dispose) => {
        const d = useDisclosure({ id: "d", ref: () => boundary });
        return { d, dispose };
      });
      flush();
      d.toggle();
      flush();
      outside.focus();
      flush();
      expect(d.open()).toBe(true);
      dispose();
    });
  });

  test("without a ref, an outside click does not dismiss (Escape-only)", () => {
    mockMatchMedia(false);
    const outside = document.createElement("div");
    document.body.append(outside);

    const { d, dispose } = createRoot((dispose) => {
      const d = useDisclosure({ id: "d" });
      return { d, dispose };
    });
    flush();
    d.toggle();
    flush();
    expect(d.open()).toBe(true);

    clickOn(outside);
    flush();
    expect(d.open()).toBe(true); // no click-outside wiring without a ref
    dispose();

    outside.remove();
    flush();
  });
});
