---
name: tailwind-design-system
description: Tailwind CSS v4 styling in this stack. Use when adding or changing styles, design tokens, theme colors, custom utilities or animations, in app.css or in a component's classes.
---

# Tailwind v4 in this stack

`frontend/src/app.css` is the whole Tailwind configuration, and v4 has no
`tailwind.config.ts`. Read `app.css` before you add a token or a class: the one you
need possibly exists. `frontend/.claude/CLAUDE.md` holds the syntax rules for classes.

## Choose where a style goes

| Need                                         | Put it in                                  |
| -------------------------------------------- | ------------------------------------------ |
| A color that changes with the theme          | A `--theme-*` token on `:root`             |
| A new fixed value that needs its own utility | `@theme`                                   |
| A small class that takes variants (`hover:`) | `@utility`                                 |
| A block of styles that many elements share   | A class in `@layer components`             |
| A style that one element uses                | Utility classes in the component           |

## Theme colors

A theme color is a semantic token: its name says the purpose, not the color. The
token changes with the theme, so the class stays the same in light and dark, and no
element needs a `dark:` variant.

Set a token that differs between light and dark in three places. The two dark blocks
must hold the same values. A token with one value for both goes in `:root` only.

```css
@layer base {
	:root {
		--theme-card-bg: var(--color-zinc-200);
	}

	/* The user chose dark. */
	:root[data-theme="dark"] {
		--theme-card-bg: var(--color-gray-900);
	}

	/* No choice: follow the device. */
	@media (prefers-color-scheme: dark) {
		:root:not([data-theme="light"]) {
			--theme-card-bg: var(--color-gray-900);
		}
	}
}
```

Use the token with the parenthesis syntax:

```tsx
<div class="rounded-2xl bg-(--theme-card-bg) p-4 text-(--theme-card-fg)" />
```

- The server renders `data-theme` from a cookie (ADR-0033). The tokens do
  the rest, so a component needs no script to choose its colors.
- Check the contrast in both themes: 4.5:1 for text, 3:1 for large text, icons and
  focus rings.

## `@theme`

Each `@theme` variable makes utilities from its namespace. `--spacing-5pct` gives
`p-5pct`, and `--animate-fade-in` gives `animate-fade-in`. Put `@theme` at the top
level, never in a selector or a media query. Put the `@keyframes` of an animation in
the same block:

```css
@theme {
	--spacing-5pct: 5%;
	--animate-fade-in: fadeIn 1s ease-out;
	@keyframes fadeIn {
		from {
			opacity: 0;
		}
	}
}
```

## `@utility`

A class from `@utility` accepts variants, such as `hover:theme-ring`. A class in
`@layer components` does not.

```css
@utility theme-ring {
	@apply ring-2 ring-(--theme-accent) outline-none;
}
```

## Gotchas

- **Tailwind reads class names only in `src/`,** as plain text. Write each class name
  in full. For a choice, select between full names: `open() ? "scale-100" : "scale-90"`.
- **`translate-*`, `scale-*` and `rotate-*` set their own CSS properties,** not
  `transform`. In a custom list, name them: `transition-[opacity,translate,scale]`.
  `transition-transform` covers all of them.
- **`text-(--token)` sets the color.** For a size, add the type:
  `text-(length:--token)`.
