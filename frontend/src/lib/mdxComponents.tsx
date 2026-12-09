import type { Component, JSX } from "solid-js";
import { Dynamic } from "solid-js/web";

// The MDX provider (`providerImportSource` in vite.config.ts, #355). MDX renders
// each Markdown tag through a component, `_components.h1`, whose default is the
// tag-name string "h1". Solid cannot render a string as a component, so each
// tag maps to a `Dynamic` that renders the real element. JSX written in an .mdx
// file is not affected. The list is every tag CommonMark Markdown produces; a
// remark plugin that adds tags (for example GFM tables) must add them here.
const MARKDOWN_TAGS = [
  "a",
  "blockquote",
  "br",
  "code",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "ul",
] as const;

type MarkdownTag = (typeof MARKDOWN_TAGS)[number];
type MarkdownComponents = Record<MarkdownTag, Component<JSX.HTMLAttributes<HTMLElement>>>;

const components = Object.fromEntries(
  MARKDOWN_TAGS.map((tag) => [
    tag,
    (props: JSX.HTMLAttributes<HTMLElement>) => <Dynamic component={tag} {...props} />,
  ]),
) as MarkdownComponents;

export function useMDXComponents(): MarkdownComponents {
  return components;
}
