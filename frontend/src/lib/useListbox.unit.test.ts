import { describe, test, expect, vi } from "vite-plus/test";
import { createRoot, createSignal, flush } from "solid-js";
import { useListbox } from "./useListbox";

function keyEvent(key: string): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
}

// The listbox is keyed: each option's key is its index, so `selectedKey` is the
// selected index and the seam derives `selectedIndex` from `items`. `onSelect`
// receives `(item, index)`; with `items[i] === i` the item equals the index.
function setup(opts?: { count?: number; selected?: number; prefix?: string }) {
  const count = opts?.count ?? 5;
  const items = Array.from({ length: count }, (_, i) => i);
  const [selected, setSelected] = createSignal(opts?.selected ?? 0);
  const onSelect = vi.fn((_item: number, idx: number) => setSelected(idx));
  const result = useListbox({
    items: () => items,
    selectedKey: selected,
    keyOf: (_item, index) => index,
    onSelect,
    label: "Test",
    idPrefix: opts?.prefix ?? "test",
  });
  return { ...result, selected, onSelect };
}

type OptionPropsOf = ReturnType<typeof setup>["getOptionProps"];

// The option paint: the seam's class keys and whether each applies. The option's
// `class` is `[base, paint]`.
const paint = (props: ReturnType<OptionPropsOf>) => props.class[1];

describe("useListbox", () => {
  describe("listboxProps", () => {
    test("has correct static attributes", () => {
      const { listboxProps, dispose } = createRoot((dispose) => {
        const { listboxProps } = setup();
        return { listboxProps, dispose };
      });
      flush();
      expect(listboxProps.role).toBe("listbox");
      expect(listboxProps.tabindex).toBe(0);
      expect(listboxProps["aria-label"]).toBe("Test");
      dispose();
    });

    test("aria-activedescendant is undefined when no focus", () => {
      const { listboxProps, dispose } = createRoot((dispose) => {
        const { listboxProps } = setup();
        return { listboxProps, dispose };
      });
      flush();
      expect(listboxProps["aria-activedescendant"]).toBeUndefined();
      dispose();
    });

    test("aria-activedescendant reflects focused option", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup();
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(0);
      expect(listboxProps["aria-activedescendant"]).toBe("test-option-0");
      dispose();
    });
  });

  describe("keyboard navigation", () => {
    test("ArrowDown moves focus forward", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup();
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(focusedIndex()).toBe(1);
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(focusedIndex()).toBe(2);
      dispose();
    });

    test("ArrowDown wraps to first item", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup({ count: 3 });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(focusedIndex()).toBe(2);
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(focusedIndex()).toBe(0);
      dispose();
    });

    test("ArrowUp moves focus backward", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup({ selected: 2 });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(2);
      listboxProps.onKeyDown(keyEvent("ArrowUp"));
      flush();
      expect(focusedIndex()).toBe(1);
      dispose();
    });

    test("ArrowUp wraps to last item", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup({ count: 3 });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(0);
      listboxProps.onKeyDown(keyEvent("ArrowUp"));
      flush();
      expect(focusedIndex()).toBe(2);
      dispose();
    });

    test("Home moves focus to first item", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup({ selected: 3 });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(3);
      listboxProps.onKeyDown(keyEvent("Home"));
      flush();
      expect(focusedIndex()).toBe(0);
      dispose();
    });

    test("End moves focus to last item", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup({ count: 5 });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      listboxProps.onKeyDown(keyEvent("End"));
      flush();
      expect(focusedIndex()).toBe(4);
      dispose();
    });

    test("Enter selects focused item", () => {
      const { listboxProps, onSelect, dispose } = createRoot((dispose) => {
        const { listboxProps, onSelect } = setup();
        return { listboxProps, onSelect, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      listboxProps.onKeyDown(keyEvent("Enter"));
      flush();
      expect(onSelect).toHaveBeenCalledWith(1, 1);
      dispose();
    });

    test("Space selects focused item", () => {
      const { listboxProps, onSelect, dispose } = createRoot((dispose) => {
        const { listboxProps, onSelect } = setup();
        return { listboxProps, onSelect, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      listboxProps.onKeyDown(keyEvent(" "));
      flush();
      expect(onSelect).toHaveBeenCalledWith(2, 2);
      dispose();
    });

    test("Enter/Space does nothing when no item focused", () => {
      const { listboxProps, onSelect, dispose } = createRoot((dispose) => {
        const { listboxProps, onSelect } = setup();
        return { listboxProps, onSelect, dispose };
      });
      flush();
      listboxProps.onKeyDown(keyEvent("Enter"));
      flush();
      listboxProps.onKeyDown(keyEvent(" "));
      flush();
      expect(onSelect).not.toHaveBeenCalled();
      dispose();
    });
  });

  describe("focus management", () => {
    test("onFocus sets focusedIndex to selected item", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup({ selected: 3 });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(3);
      dispose();
    });

    test("onFocus defaults to 0 when no selection", () => {
      const [selected] = createSignal(-1);
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = useListbox({
          items: () => [0, 1, 2, 3, 4],
          selectedKey: selected,
          keyOf: (_item, index) => index,
          onSelect: () => {},
          label: "Test",
        });
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(0);
      dispose();
    });

    test("onBlur resets focusedIndex", () => {
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = setup();
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(focusedIndex()).toBe(0);
      listboxProps.onBlur();
      flush();
      expect(focusedIndex()).toBe(-1);
      dispose();
    });
  });

  // #38: the active-option focus ring is keyboard-modality only. The ring reaches
  // the DOM only through the option paint, so these tests observe it the way the
  // cards render it — the `"ring-2"` key in `paint(getOptionProps(i, ""))` — and
  // derive the ringed index from that (or -1 when no option carries the ring).
  const ringedIndex = (getOptionProps: OptionPropsOf, count = 5) => {
    for (let i = 0; i < count; i++) {
      if (paint(getOptionProps(i, ""))["ring-2"]) return i;
    }
    return -1;
  };

  describe("ring visibility (keyboard modality, #38)", () => {
    test("no option carries the ring without keyboard focus", () => {
      const { getOptionProps, dispose } = createRoot((dispose) => {
        const { getOptionProps } = setup();
        return { getOptionProps, dispose };
      });
      flush();
      expect(ringedIndex(getOptionProps)).toBe(-1);
      dispose();
    });

    test("keyboard focus shows the ring on the active option", () => {
      const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
        const { listboxProps, getOptionProps } = setup({ selected: 2 });
        return { listboxProps, getOptionProps, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(ringedIndex(getOptionProps)).toBe(2);
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(ringedIndex(getOptionProps)).toBe(3);
      dispose();
    });

    test("onClick selects but never shows the ring (no keyboard focus)", () => {
      const { getOptionProps, focusedIndex, onSelect, dispose } = createRoot((dispose) => {
        const { getOptionProps, focusedIndex, onSelect } = setup();
        return { getOptionProps, focusedIndex, onSelect, dispose };
      });
      flush();
      getOptionProps(3, "").onClick();
      flush();
      expect(onSelect).toHaveBeenCalledWith(3, 3);
      // active index tracked (so keyboard resumes here) but ring stays hidden
      expect(focusedIndex()).toBe(3);
      expect(ringedIndex(getOptionProps)).toBe(-1);
      dispose();
    });

    test("a pointer press before focus keeps the ring hidden", () => {
      const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
        const { listboxProps, getOptionProps } = setup();
        // browser order on a mouse click: pointerdown, then the listbox focuses
        return { listboxProps, getOptionProps, dispose };
      });
      flush();
      listboxProps.onPointerDown();
      flush();
      listboxProps.onFocus();
      flush();
      expect(ringedIndex(getOptionProps)).toBe(-1);
      dispose();
    });

    test("a pointer press on an already keyboard-focused listbox clears the ring", () => {
      const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
        const { listboxProps, getOptionProps } = setup();
        return { listboxProps, getOptionProps, dispose };
      });
      flush();
      listboxProps.onFocus(); // Tab in — ring visible
      flush();
      expect(ringedIndex(getOptionProps)).toBe(0);
      flush();
      listboxProps.onPointerDown(); // mouse click while focus stays put
      flush();
      expect(ringedIndex(getOptionProps)).toBe(-1);
      dispose();
    });

    test("blur removes the ring", () => {
      const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
        const { listboxProps, getOptionProps } = setup();
        return { listboxProps, getOptionProps, dispose };
      });
      flush();
      listboxProps.onFocus();
      flush();
      expect(ringedIndex(getOptionProps)).toBe(0);
      listboxProps.onBlur();
      flush();
      expect(ringedIndex(getOptionProps)).toBe(-1);
      dispose();
    });

    test("keyboard navigation resumes from a clicked option", () => {
      const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
        const { listboxProps, getOptionProps } = setup();
        return { listboxProps, getOptionProps, dispose };
      });
      flush();
      getOptionProps(3, "").onClick(); // pointer: no ring, but index tracked
      flush();
      expect(ringedIndex(getOptionProps)).toBe(-1);
      flush();
      listboxProps.onFocus(); // Tab in (no pointerdown) — keyboard modality
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(ringedIndex(getOptionProps)).toBe(4);
      dispose();
    });

    test("aria-activedescendant is not advertised after a pointer click", () => {
      const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
        const { listboxProps, getOptionProps } = setup();
        return { listboxProps, getOptionProps, dispose };
      });
      flush();
      getOptionProps(2, "").onClick();
      flush();
      expect(listboxProps["aria-activedescendant"]).toBeUndefined();
      dispose();
    });
  });

  describe("getOptionProps", () => {
    test("returns correct static attributes", () => {
      const { getOptionProps, dispose } = createRoot((dispose) => {
        const { getOptionProps } = setup({ prefix: "cat" });
        return { getOptionProps, dispose };
      });
      flush();
      const props = getOptionProps(2, "");
      expect(props.id).toBe("cat-option-2");
      expect(props.role).toBe("option");
      expect(props.tabindex).toBe(-1);
      dispose();
    });

    test("aria-selected reflects selectedIndex", () => {
      const { getOptionProps, dispose } = createRoot((dispose) => {
        const { getOptionProps } = setup({ selected: 2 });
        return { getOptionProps, dispose };
      });
      flush();
      expect(getOptionProps(2, "")["aria-selected"]).toBe("true");
      expect(getOptionProps(0, "")["aria-selected"]).toBe("false");
      dispose();
    });

    test("onClick calls onSelect and sets focusedIndex", () => {
      const { getOptionProps, onSelect, focusedIndex, dispose } = createRoot((dispose) => {
        const { getOptionProps, onSelect, focusedIndex } = setup();
        return { getOptionProps, onSelect, focusedIndex, dispose };
      });
      flush();
      getOptionProps(3, "").onClick();
      flush();
      expect(onSelect).toHaveBeenCalledWith(3, 3);
      expect(focusedIndex()).toBe(3);
      dispose();
    });

    // The seam owns the option paint so cards pass data, not classes (#37/#38).
    // `class` carries the selection highlight and the keyboard-only ring.
    describe("option paint (class)", () => {
      test("highlights only the selected option", () => {
        const { getOptionProps, dispose } = createRoot((dispose) => {
          const { getOptionProps } = setup({ selected: 2 });
          return { getOptionProps, dispose };
        });
        flush();
        expect(paint(getOptionProps(2, ""))["bg-(--theme-highlight)"]).toBe(true);
        expect(paint(getOptionProps(0, ""))["bg-(--theme-highlight)"]).toBe(false);
        dispose();
      });

      test("rings only the keyboard-active option, never on pointer selection", () => {
        const { listboxProps, getOptionProps, dispose } = createRoot((dispose) => {
          const { listboxProps, getOptionProps } = setup({ selected: 1 });
          // no keyboard focus yet → no ring anywhere
          return { listboxProps, getOptionProps, dispose };
        });
        flush();
        expect(paint(getOptionProps(1, ""))["ring-2"]).toBe(false);
        expect(paint(getOptionProps(1, ""))["ring-(--theme-accent)"]).toBe(false);
        // Tab in → ring paints the active option
        listboxProps.onFocus();
        flush();
        expect(paint(getOptionProps(1, ""))["ring-2"]).toBe(true);
        expect(paint(getOptionProps(1, ""))["ring-(--theme-accent)"]).toBe(true);
        expect(paint(getOptionProps(0, ""))["ring-2"]).toBe(false);
        dispose();
      });
    });
  });

  // The seam is keyed: cards hand it `items` + a `selectedKey`, not a pre-computed
  // index. It derives the selected index itself, absorbing the index↔id adapter
  // the id-keyed cards used to duplicate.
  describe("keyed selection", () => {
    const items = [{ id: 10 }, { id: 20 }, { id: 30 }];

    test("derives the selected index from a non-index key", () => {
      const [selectedKey] = createSignal(20);
      const { getOptionProps, dispose } = createRoot((dispose) => {
        const { getOptionProps } = useListbox({
          items: () => items,
          selectedKey,
          keyOf: (item) => item.id,
          onSelect: () => {},
          label: "Keyed",
        });
        return { getOptionProps, dispose };
      });
      flush();
      expect(getOptionProps(1, "")["aria-selected"]).toBe("true");
      expect(paint(getOptionProps(1, ""))["bg-(--theme-highlight)"]).toBe(true);
      expect(getOptionProps(0, "")["aria-selected"]).toBe("false");
      dispose();
    });

    test("onSelect receives the picked item and its index", () => {
      const [selectedKey] = createSignal(10);
      const onSelect = vi.fn();
      const { getOptionProps, dispose } = createRoot((dispose) => {
        const { getOptionProps } = useListbox({
          items: () => items,
          selectedKey,
          keyOf: (item) => item.id,
          onSelect,
          label: "Keyed",
        });
        return { getOptionProps, dispose };
      });
      flush();
      getOptionProps(2, "").onClick();
      flush();
      expect(onSelect).toHaveBeenCalledWith({ id: 30 }, 2);
      dispose();
    });

    test("nothing is selected when no key matches", () => {
      const [selectedKey] = createSignal(999);
      const { getOptionProps, dispose } = createRoot((dispose) => {
        const { getOptionProps } = useListbox({
          items: () => items,
          selectedKey,
          keyOf: (item) => item.id,
          onSelect: () => {},
          label: "Keyed",
        });
        return { getOptionProps, dispose };
      });
      flush();
      expect(getOptionProps(0, "")["aria-selected"]).toBe("false");
      expect(getOptionProps(1, "")["aria-selected"]).toBe("false");
      expect(getOptionProps(2, "")["aria-selected"]).toBe("false");
      dispose();
    });

    test("undefined items yields an empty listbox (count 0)", () => {
      const [selectedKey] = createSignal<number | undefined>(undefined);
      const { listboxProps, focusedIndex, dispose } = createRoot((dispose) => {
        const { listboxProps, focusedIndex } = useListbox({
          items: () => undefined,
          selectedKey,
          keyOf: (item: { id: number }) => item.id,
          onSelect: () => {},
          label: "Keyed",
        });
        // a keydown on an empty listbox is a no-op (guards count === 0)
        return { listboxProps, focusedIndex, dispose };
      });
      flush();
      listboxProps.onKeyDown(keyEvent("ArrowDown"));
      flush();
      expect(focusedIndex()).toBe(-1);
      dispose();
    });
  });
});
