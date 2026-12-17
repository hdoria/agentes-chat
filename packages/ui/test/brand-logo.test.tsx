import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { cleanup, render } from "@testing-library/react";
import { setBrandArt } from "../src/brand-art";
import { Logo, LogoMark } from "../src/components/Logo";

/** ADR 0316: under a brand of one's own the kit draws its art, or its initial, never agentes.chat's agent mark. */

afterEach(() => {
  cleanup();
  setBrandArt(null);
});

const agentMark = (root: HTMLElement) => root.querySelector(".ac-logo__eyes");

describe("the logo under a brand", () => {
  test("its full logo as a picture, named for the brand", () => {
    setBrandArt({ name: "Acme Chat", logo: "/brand/logo.svg", mark: "/brand/mark.svg" });
    const { container } = render(<Logo size={24} />);
    const logo = container.querySelector(".ac-logo");
    expect(logo?.getAttribute("aria-label")).toBe("Acme Chat");
    expect(container.querySelector("img.ac-logo__art")?.getAttribute("src")).toBe("/brand/logo.svg");
    expect(container.textContent).not.toContain("agentes");
    expect(agentMark(container)).toBeNull();
  });

  test("its mark and name where it brings no logo, its initial where it brings no mark", () => {
    setBrandArt({ name: "acme chat" });
    const { container } = render(<Logo />);
    expect(container.textContent).toContain("acme chat");
    expect(container.querySelector(".ac-logo__initial")?.textContent).toBe("A");
    expect(agentMark(container)).toBeNull();
  });

  test("the mark alone, sized as asked", () => {
    setBrandArt({ name: "Acme Chat", mark: "/brand/mark.svg" });
    const { container } = render(<LogoMark size={48} label="Acme Chat" />);
    const img = container.querySelector("img.ac-logo__mark");
    expect(img?.getAttribute("src")).toBe("/brand/mark.svg");
    expect(img?.getAttribute("alt")).toBe("Acme Chat");
    expect((img as HTMLElement | null)?.style.width).toBe("48px");
  });

  test("agentes.chat's own logo with no brand", () => {
    const { container } = render(<Logo />);
    expect(container.querySelector(".ac-logo")?.getAttribute("aria-label")).toBe("agentes");
    expect(agentMark(container)).not.toBeNull();
  });
});
