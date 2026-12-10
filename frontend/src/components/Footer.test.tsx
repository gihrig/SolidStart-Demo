import { describe, it, expect } from "vite-plus/test";
import { render, screen } from "@solidjs/testing-library";
import { memoryRouter } from "~/lib/test-utils";
import Footer from "./Footer";

// A router on an in-memory history at `path`, with Footer as the page for
// every path, so `useLocation()` has its route context.
const renderWithRouter = (path: string = "/") => {
  const { Router } = memoryRouter([{ path: "*", component: Footer }], path);
  return render(() => <Router />);
};

describe("<Footer />", () => {
  it("renders navigation with Home, About and ReadMe links", () => {
    renderWithRouter();

    const footer = screen.getByRole("contentinfo");
    expect(footer).toBeInTheDocument();

    const homeLink = screen.getByRole("link", { name: "Home" });
    const aboutLink = screen.getByRole("link", { name: "About" });
    const readmeLink = screen.getByRole("link", { name: "ReadMe" });

    expect(homeLink).toHaveAttribute("href", "/");
    expect(aboutLink).toHaveAttribute("href", "/about");
    expect(readmeLink).toHaveAttribute("href", "/readme");
    expect(screen.queryByRole("link", { name: "FullStack" })).not.toBeInTheDocument();
  });

  it("does not render a Jedi link (Jedi is now the home page)", () => {
    renderWithRouter();
    expect(screen.queryByRole("link", { name: "Jedi" })).not.toBeInTheDocument();
  });

  it("applies active styling to Home link when on home path", () => {
    renderWithRouter("/");

    expect(screen.getByRole("link", { name: "Home" })).toHaveClass("border-sky-600");
    expect(screen.getByRole("link", { name: "About" })).toHaveClass("border-transparent");
    expect(screen.getByRole("link", { name: "ReadMe" })).toHaveClass("border-transparent");
  });

  it("applies active styling to About link when on about path", () => {
    renderWithRouter("/about");

    expect(screen.getByRole("link", { name: "Home" })).toHaveClass("border-transparent");
    expect(screen.getByRole("link", { name: "About" })).toHaveClass("border-sky-600");
    expect(screen.getByRole("link", { name: "ReadMe" })).toHaveClass("border-transparent");
  });

  it("applies active styling to ReadMe link when on /readme path", () => {
    renderWithRouter("/readme");

    expect(screen.getByRole("link", { name: "Home" })).toHaveClass("border-transparent");
    expect(screen.getByRole("link", { name: "About" })).toHaveClass("border-transparent");
    expect(screen.getByRole("link", { name: "ReadMe" })).toHaveClass("border-sky-600");
  });

  it("renders all links as inactive on unknown path", () => {
    renderWithRouter("/unknown");

    expect(screen.getByRole("link", { name: "Home" })).toHaveClass("border-transparent");
    expect(screen.getByRole("link", { name: "About" })).toHaveClass("border-transparent");
    expect(screen.getByRole("link", { name: "ReadMe" })).toHaveClass("border-transparent");
  });
});
