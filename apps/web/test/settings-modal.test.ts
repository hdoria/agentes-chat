import { describe, expect, test } from "bun:test";
import type { ParsedLocation } from "@tanstack/react-router";
import { settingsOpen, settingsOver, withoutSettings, withSettings } from "@/pages/settings-modal";

const at = (pathname: string, search: Record<string, unknown> = {}, hash = "") =>
  ({ pathname, search, hash }) as unknown as ParsedLocation;

describe("Settings over the page", () => {
  test("the address names the section they show, and only a real one", () => {
    expect(settingsOpen({ settings: "connectors" })).toBe("connectors");
    expect(settingsOpen({ settings: "nope" })).toBeNull();
    expect(settingsOpen({})).toBeNull();
  });

  test("opening keeps the page's own address and swaps what the last section read for the new one's", () => {
    const page = { m: "msg-1", settings: "connectors", service: "github", connected: "github" };
    expect(withSettings(page, "usage", { tab: "accounts" })).toEqual({
      m: "msg-1",
      settings: "usage",
      tab: "accounts",
    });
    expect(withoutSettings(page)).toEqual({ m: "msg-1" });
  });

  test("a settings address opens over the page the router last showed, in the same workspace", () => {
    expect(settingsOver("o1", at("/org/o1/c/ch1", { m: "msg-1" }, "x"), "general", {})).toEqual({
      href: "/org/o1/c/ch1?m=msg-1&settings=general#x",
      replace: true,
    });
    // Back from OAuth, what the section reads comes along.
    expect(settingsOver("o1", at("/org/o1/home"), "connectors", { connected: "github" }).href).toBe(
      "/org/o1/home?settings=connectors&connected=github",
    );
    // A part of the section to land on (`#jev`) goes with them, over the page's own.
    expect(settingsOver("o1", at("/org/o1/c/ch1", {}, "x"), "usage", {}, "jev").href).toBe(
      "/org/o1/c/ch1?settings=usage#jev",
    );
  });

  test("a direct link, another workspace's page or a settings page leaves the workspace's home under them", () => {
    expect(settingsOver("o1", undefined, "account", {}).href).toBe("/org/o1/home?settings=account");
    expect(settingsOver("o1", at("/org/o2/home"), "account", {}).href).toBe("/org/o1/home?settings=account");
    expect(settingsOver("o1", at("/org/o1/settings/devices/m1"), "account", {}).href).toBe(
      "/org/o1/home?settings=account",
    );
    expect(settingsOver("o1", at("/login"), "account", {}).href).toBe("/org/o1/home?settings=account");
  });
});
