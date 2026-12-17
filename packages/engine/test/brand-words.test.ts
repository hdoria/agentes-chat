import { afterEach, describe, expect, test } from "bun:test";
import { serverText } from "@agenteschat/i18n";
import { DEFAULT_BRAND, setBrand } from "@agenteschat/i18n/brand";
import { wordsFor } from "../src/email/words";
import { pushStrings } from "../src/push/messages";

afterEach(() => setBrand(DEFAULT_BRAND));

describe("a server's brand in the words it writes itself (ADR 0316)", () => {
  test("emails say the brand, in every language, and keep people's addresses", () => {
    setBrand({ name: "Acme Chat", shortName: "Acme" });
    expect(wordsFor("en").verify.subject).toBe("Confirm your email for Acme Chat");
    expect(JSON.stringify(wordsFor("en").sentBy("chat.example.com"))).toContain("Acme Chat server");
    expect(JSON.stringify(wordsFor("en").sentBy(null))).not.toContain("agentes.chat");
    expect(wordsFor("pt-BR").verify.subject).toContain("Acme Chat");
    expect(wordsFor("pt-BR").verify.subject).not.toContain("agentes.chat");
  });

  test("pushes say the brand", () => {
    setBrand({ name: "Acme Chat", shortName: "Acme" });
    expect(pushStrings("en").desktopHandoffBody).toBe("Open Acme Chat on a laptop to help.");
  });

  test("serverText says the brand, and the short name only under its keys", () => {
    setBrand({ name: "Acme Chat", shortName: "Acme" });
    expect(serverText("en", "app.name")).toBe("Acme");
    expect(serverText("en", "settings.about.basedOn")).toContain("agentes.chat");
  });

  test("the default brand changes nothing", () => {
    expect(wordsFor("en").verify.subject).toBe("Confirm your email for agentes.chat");
    expect(pushStrings("en").desktopHandoffBody).toBe("Open agentes.chat on a laptop to help.");
    expect(serverText("en", "app.name")).toBe("agentes");
  });
});
