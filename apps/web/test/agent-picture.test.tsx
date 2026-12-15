import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { Avatar } from "@agenteschat/ui";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** An agent's picture (ADR 0313): the popover under its face, its three tabs, and the picture where the agent shows. */

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const PICTURE = `/api/app/agent-pictures/${ORG_ID}/${ADA_ID}/0123456789abcdef.png`;

const ada = (state: FakeState) => state.agents.find((a) => a.id === ADA_ID);

async function openPopover(state: FakeState, query = "") {
  const app = await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}${query}`, { api: createFakeApi(state) });
  await settle(8);
  const [face] = screen().getAllByRole("button", { name: "Mudar a imagem de Ada" });
  await click(face as HTMLElement);
  await settle(2);
  return Object.assign(screen().getByRole("dialog", { name: "Imagem de Ada" }), { router: app.router });
}

/** Kit tabs move on the press, as a pointer does. */
const tab = async (popover: HTMLElement, name: string) => {
  await act(async () => fireEvent.mouseDown(within(popover).getByRole("tab", { name }), { button: 0 }));
  await settle(2);
};

describe("the face as the agent's picture", () => {
  test("a picture shows in its tile's shape, the small file for small faces; the symbol where it can't load", async () => {
    const { container, rerender } = render(
      <Avatar kind="agent" name="Ada" size="sm" picture={PICTURE} appearance={{ color: "rose", eyes: "happy" }} />,
    );
    const face = container.querySelector(".ac-avatar") as HTMLElement;
    expect(face.className).toContain("ac-avatar--picture");
    const img = face.querySelector("img.ac-avatar__picture") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(PICTURE.replace(".png", ".sm.png"));
    // The symbol's eyes aren't drawn over a picture.
    expect(face.getAttribute("data-eyes")).toBeNull();
    rerender(<Avatar kind="agent" name="Ada" size="xl" picture={PICTURE} appearance={{ color: "rose" }} />);
    expect(container.querySelector("img.ac-avatar__picture")?.getAttribute("src")).toBe(PICTURE);
    await act(async () => fireEvent.error(container.querySelector("img.ac-avatar__picture") as HTMLElement));
    expect(container.querySelector("img.ac-avatar__picture")).toBeNull();
    expect(container.querySelector("canvas.ac-avatar__canvas")).not.toBeNull();
  });

  test("the agent's look carries it to its page and the sidebar", async () => {
    const state = seedState();
    const agent = ada(state);
    if (agent) agent.appearance = { color: "rose", eyes: "round", accessory: "none", picture: PICTURE };
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}`, { api: createFakeApi(state) });
    await settle(8);
    const hero = document.querySelector(".agp-face img.ac-avatar__picture");
    expect(hero?.getAttribute("src")).toBe(PICTURE);
    const nav = screen().getByRole("navigation", { name: "Navegação do workspace" });
    expect(nav.querySelector("img.ac-avatar__picture")?.getAttribute("src")).toBe(PICTURE.replace(".png", ".sm.png"));
  });
});

describe("who may change it", () => {
  test("a member who doesn't own or manage the agent sees its face, not a button", async () => {
    const state = seedState();
    const org = state.me?.organizations[0];
    if (org) org.role = "member";
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}`, { api: createFakeApi(state) });
    await settle(8);
    expect(screen().queryByRole("button", { name: "Mudar a imagem de Ada" })).toBeNull();
    expect(document.querySelector(".agp-face .ac-avatar")).not.toBeNull();
  });
});

describe("the popover", () => {
  test("Look: three tabs; a pick saves the look at once; Voltar ao padrão goes back to the default", async () => {
    const state = seedState();
    const popover = await openPopover(state);
    expect(
      within(popover)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Aparência", "Gerar", "Enviar"]);
    await click(within(within(popover).getByRole("group", { name: "Cor" })).getByRole("button", { name: "Rosa" }));
    await settle(4);
    const updates = () => state.calls.filter((c) => c.method === "agents.update").map((c) => c.args[2]);
    expect(updates().at(-1)).toMatchObject({ appearance: { color: "rose" } });
    await click(within(popover).getByRole("button", { name: "Voltar ao padrão" }));
    await settle(4);
    expect(updates().at(-1)).toEqual({ appearance: { color: "sky", eyes: "round", accessory: "none" } });
  });

  test("Look with a picture: says so, and Usar o símbolo takes it away", async () => {
    const state = seedState();
    const agent = ada(state);
    if (agent) agent.appearance = { color: "rose", eyes: "round", accessory: "none", picture: PICTURE };
    const popover = await openPopover(state);
    expect(popover.textContent).toContain("Uma imagem aparece no lugar do símbolo.");
    await click(within(popover).getByRole("button", { name: "Usar o símbolo" }));
    await settle(4);
    expect(state.calls.some((c) => c.method === "agents.removePicture")).toBe(true);
    expect(ada(state)?.appearance).toEqual({ color: "rose", eyes: "round", accessory: "none" });
  });

  test("Gerar: names the model, shows the picture made before it is kept, Usar esta imagem saves it", async () => {
    const state = seedState();
    const popover = await openPopover(state);
    await tab(popover, "Gerar");
    expect(popover.textContent).toContain("Feita por Nano Banana 2.1. Cada imagem gerada conta no orçamento de Ada.");
    const generate = within(popover).getByRole("button", { name: "Gerar" });
    expect(generate.hasAttribute("disabled") || generate.getAttribute("aria-disabled") === "true").toBe(true);
    const field = within(popover).getByRole("textbox", { name: "Descreva a imagem" });
    await act(async () => fireEvent.change(field, { target: { value: "  uma raposa de cachecol  " } }));
    await click(within(popover).getByRole("button", { name: "Gerar" }));
    await settle(4);
    expect(state.calls.find((c) => c.method === "agents.generatePicture")?.args[2]).toBe("uma raposa de cachecol");
    // Nothing is saved until it is chosen.
    expect(state.calls.some((c) => c.method === "agents.setPicture")).toBe(false);
    const preview = within(popover).getByRole("img", { name: "A imagem como vai aparecer" });
    expect(preview.getAttribute("src")).toStartWith("data:image/png;base64,");
    await click(within(popover).getByRole("button", { name: "Usar esta imagem" }));
    await settle(6);
    expect(state.calls.some((c) => c.method === "agents.setPicture")).toBe(true);
    expect(ada(state)?.appearance?.picture).toStartWith(`/api/app/agent-pictures/${ORG_ID}/${ADA_ID}/`);
    // The popover closes, and the face is the picture.
    expect(screen().queryByRole("dialog", { name: "Imagem de Ada" })).toBeNull();
    expect(document.querySelector(".agp-face img.ac-avatar__picture")).not.toBeNull();
  });

  test("Gerar with no key for an image AI: says so and leads who may add one to the keys", async () => {
    const state = seedState();
    state.pictureModel = null;
    const popover = await openPopover(state);
    await tab(popover, "Gerar");
    expect(popover.textContent).toContain("é preciso uma chave de uma IA de imagens");
    expect(within(popover).queryByRole("textbox")).toBeNull();
    await click(within(popover).getByRole("button", { name: "Adicionar chave" }));
    await settle(4);
    // Settings open over the agent's page (ADR 0311): its old address lands there with the section to show.
    const { pathname, search } = popover.router.state.location;
    expect(pathname).toBe(`/org/${ORG_ID}/agents/${ADA_ID}`);
    expect(new URLSearchParams(search).get("settings")).toBe("usage");
  });

  test("Enviar: a dropped image shows first and is kept with Usar esta imagem; anything else is refused", async () => {
    const state = seedState();
    const popover = await openPopover(state);
    await tab(popover, "Enviar");
    const drop = popover.querySelector(".agpic__drop") as HTMLElement;
    const text = new File(["hello"], "notes.txt", { type: "text/plain" });
    await act(async () => fireEvent.drop(drop, { dataTransfer: { files: [text], types: ["Files"] } }));
    await settle(2);
    expect(within(popover).getByRole("alert").textContent).toBeTruthy();
    const png = new File([Uint8Array.from(atob(PNG_1PX), (c) => c.charCodeAt(0))], "ada.png", { type: "image/png" });
    await act(async () => fireEvent.drop(drop, { dataTransfer: { files: [png], types: ["Files"] } }));
    await settle(4);
    expect(within(popover).getByRole("img", { name: "A imagem como vai aparecer" })).toBeTruthy();
    expect(state.calls.some((c) => c.method === "agents.setPicture")).toBe(false);
    await click(within(popover).getByRole("button", { name: "Usar esta imagem" }));
    await settle(6);
    const call = state.calls.find((c) => c.method === "agents.setPicture");
    expect(call?.args[2]).toBe("image/png");
    expect(ada(state)?.appearance?.picture).toBeTruthy();
  });

  test("on the agent's settings its face opens the same popover", async () => {
    const popover = await openPopover(seedState(), "?tab=settings");
    expect(within(popover).getAllByRole("tab")).toHaveLength(3);
  });
});

const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOI7r32HwAFwwK+B8CVwgAAAABJRU5ErkJggg==";
