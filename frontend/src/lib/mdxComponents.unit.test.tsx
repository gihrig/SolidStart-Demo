import { render } from "@solidjs/testing-library";
import { describe, it, expect } from "vite-plus/test";
import { useMDXComponents } from "./mdxComponents";

// MDX renders each Markdown tag through the provider's component (#355).
describe("useMDXComponents", () => {
  it("renders a Markdown heading as a real element with its children", () => {
    const { h1: H1 } = useMDXComponents();
    const { container } = render(() => <H1 id="top">Readme</H1>);
    const heading = container.querySelector("h1");
    expect(heading?.textContent).toBe("Readme");
    expect(heading?.id).toBe("top");
  });

  it("maps every tag that CommonMark Markdown produces", () => {
    expect(Object.keys(useMDXComponents()).sort()).toEqual(
      [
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
      ].sort(),
    );
  });
});
