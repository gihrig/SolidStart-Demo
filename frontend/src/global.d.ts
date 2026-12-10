// `focusable` is a valid SVG attribute (paired with aria-hidden on decorative
// icons) that Solid's JSX types omit. Teach TS about it. The JSX namespace is
// declared in @solidjs/web's `types/jsx` module, so the augmentation names it.
declare module "@solidjs/web/types/jsx.js" {
  namespace JSX {
    interface SvgSVGAttributes<T> {
      focusable?: "true" | "false";
    }
  }
}

export {};
