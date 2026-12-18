import { afterEach, describe, expect, test } from "bun:test";
import { serverText } from "@agenteschat/i18n";
import { DEFAULT_BRAND, setBrand } from "@agenteschat/i18n/brand";
import { type EmailTemplate, emailArtAt, renderEmail } from "../src";
import { wordsFor } from "../src/email/words";
import { pushStrings } from "../src/push/messages";
import { EMAIL_SAMPLES } from "./email-samples";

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

describe("a brand's head on its emails (ADR 0316)", () => {
  const verify = EMAIL_SAMPLES["verify_email.en"] as EmailTemplate;
  const logo = {
    src: "https://chat.acme.example/brand/email-logo.png",
    content: new Uint8Array([1, 2]),
    width: 120,
    height: 36,
  };

  test("its logo, linked from its own address, and never agentes.chat's", () => {
    const art = { ...emailArtAt("https://chat.acme.example"), brand: { name: "Acme Chat", logo } };
    const { html, inline } = renderEmail(verify, art);
    expect(html).toContain(
      'src="https://chat.acme.example/brand/email-logo.png" width="120" height="36" alt="Acme Chat"',
    );
    expect(html).not.toContain("logo-ink-tile.png");
    expect(html).not.toContain("logo-bone.png");
    // The sky band carries agentes.chat's agents: not under another brand.
    expect(html).not.toContain("sky-band.png");
    expect(inline).toEqual([]);
  });

  test("attached where the address is private", () => {
    const art = {
      ...emailArtAt("https://chat.acme.example"),
      base: null,
      files: new Map(),
      brand: { name: "Acme Chat", logo },
    };
    const { html, inline } = renderEmail(verify, art);
    expect(html).toContain('src="cid:email-logo@agentes.chat"');
    expect(inline.map((part) => part.filename)).toEqual(["email-logo.png"]);
  });

  test("its name in words where it brings no logo", () => {
    const art = { ...emailArtAt("https://chat.acme.example"), brand: { name: "Acme Chat", logo: null } };
    const { html } = renderEmail(verify, art);
    expect(html).toMatch(/<span class="ink"[^>]*>Acme Chat<\/span>/);
    expect(html).not.toContain("logo-ink-tile.png");
  });

  test("agentes.chat's logo with no brand", () => {
    expect(renderEmail(verify, emailArtAt("https://chat.acme.example")).html).toContain("logo-ink-tile.png");
  });
});
