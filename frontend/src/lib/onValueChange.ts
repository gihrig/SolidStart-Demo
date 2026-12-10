import { createEffect } from "solid-js";

/**
 * Run `fn` each time `source` changes to a new value; never for the first
 * value. Solid 2 effects do not compare, and a `defer: true` effect skips only
 * its first callback, which can arrive late: after the first async value
 * settles, so after a click that the callback then undoes (#360). This
 * compares each value with the last one, so a late or repeated callback with
 * an unchanged value does nothing.
 */
export function onValueChange<T>(source: () => T, fn: () => void): void {
  let last: { value: T } | undefined;
  createEffect(source, (value) => {
    const changed = last !== undefined && last.value !== value;
    last = { value };
    if (changed) fn();
  });
}
