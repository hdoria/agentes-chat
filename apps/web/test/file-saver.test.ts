import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { fileSaver } from "@/components/artifacts/fileSaver";

afterEach(() => {
  fileSaver.saving = null;
});

test("a save clicks a download link for the name and tells whoever listens", () => {
  const clicked: { href: string; download: string }[] = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    clicked.push({ href: this.getAttribute("href") ?? "", download: this.download });
  };
  const heard: string[] = [];
  fileSaver.saving = (name) => void heard.push(name);
  try {
    fileSaver.save("/api/app/organizations/o/artifacts/a/file?version=2", "dois-toques.zip");
  } finally {
    HTMLAnchorElement.prototype.click = click;
  }
  expect(clicked).toEqual([
    { href: "/api/app/organizations/o/artifacts/a/file?version=2", download: "dois-toques.zip" },
  ]);
  expect(heard).toEqual(["dois-toques.zip"]);
  expect(document.querySelector("a[download]")).toBeNull();
});

test("with nobody listening a save is only the click", () => {
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = () => {};
  try {
    expect(() => fileSaver.save("/x", "x.zip")).not.toThrow();
  } finally {
    HTMLAnchorElement.prototype.click = click;
  }
});
