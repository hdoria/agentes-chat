import { expect, test } from "bun:test";
import { hexOf } from "../src/theme";

test("a painted color reads back as #rrggbb, however the browser wrote it", () => {
  expect(hexOf("rgb(246, 246, 243)")).toBe("#f6f6f3");
  expect(hexOf("rgba(0, 0, 0, 0.5)")).toBe("#000000");
  expect(hexOf("color(srgb 0.964706 0.964706 0.952941)")).toBe("#f6f6f3");
  expect(hexOf("#F6F6F3")).toBe("#f6f6f3");
  expect(hexOf("color-mix(in srgb, red, blue)")).toBeNull();
});
