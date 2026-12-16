import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { act, cleanup, render } from "@testing-library/react";
import { Icon, setIconSet } from "../src";

afterEach(() => {
  cleanup();
  setIconSet("own");
});

const svg = (container: HTMLElement) => container.querySelector("svg") as SVGSVGElement;

describe("icon sets (ADR 0313)", () => {
  test("by default the kit draws its own icons, and <html> carries no set", () => {
    const { container } = render(<Icon name="search" />);
    expect(svg(container).getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg(container).classList.contains("ac-icon--ph")).toBe(false);
    expect(document.documentElement.dataset.icons).toBeUndefined();
  });

  test("with Phosphor on, a name it has a match for is drawn from it, and the change reaches icons already drawn", () => {
    const { container } = render(<Icon name="search" />);
    act(() => setIconSet("phosphor"));
    expect(svg(container).getAttribute("viewBox")).toBe("0 0 256 256");
    expect(svg(container).classList.contains("ac-icon--ph")).toBe(true);
    expect(document.documentElement.dataset.icons).toBe("phosphor");
    act(() => setIconSet("own"));
    expect(svg(container).getAttribute("viewBox")).toBe("0 0 20 20");
    expect(document.documentElement.dataset.icons).toBeUndefined();
  });

  test("with Phosphor on, a name with no match keeps the kit's own drawing", () => {
    act(() => setIconSet("phosphor"));
    const { container } = render(<Icon name="brainClaudeCode" />);
    expect(svg(container).getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg(container).classList.contains("ac-icon--ph")).toBe(false);
  });
});
