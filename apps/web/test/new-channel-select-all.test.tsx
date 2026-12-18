import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, GENERAL_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));

const openCreate = async (state = seedState()) => {
  await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: createFakeApi(state) });
  await settle(8);
  const nav = screen().getByRole("navigation", { name: "Navegação do workspace" });
  const plus = within(nav).getByRole("button", { name: "Novo canal" });
  await act(async () => {
    fireEvent.keyDown(plus, { key: "Enter" });
    fireEvent.keyUp(plus, { key: "Enter" });
  });
  await settle(2);
  await click(screen().getByRole("menuitem", { name: "Novo canal" }));
  await settle(2);
  return { state, dialog: screen().getByRole("dialog", { name: "Criar canal" }) };
};

const boxes = (dialog: HTMLElement) =>
  within(within(dialog).getByRole("region", { name: "Buscar pessoa ou agente" })).getAllByRole("checkbox");
const ticked = (dialog: HTMLElement) => boxes(dialog).filter((b) => b.getAttribute("aria-checked") === "true");

describe("Criar canal: every initial member at once", () => {
  test("Marcar todos ticks every row the search shows, then Desmarcar todos unticks them", async () => {
    const { state, dialog } = await openCreate();
    const all = boxes(dialog).length;
    expect(all).toBeGreaterThan(1);
    await click(within(dialog).getByRole("button", { name: "Marcar todos" }));
    expect(ticked(dialog)).toHaveLength(all);
    expect(dialog.textContent).toContain(`${all} selecionados`);
    await click(within(dialog).getByRole("button", { name: "Desmarcar todos" }));
    expect(ticked(dialog)).toHaveLength(0);

    // Ticked again, the channel is created with all of them.
    await click(within(dialog).getByRole("button", { name: "Marcar todos" }));
    await act(async () => fireEvent.change(within(dialog).getByLabelText("Nome"), { target: { value: "marketing" } }));
    await click(within(dialog).getByRole("button", { name: "Criar #marketing" }));
    await settle(4);
    const created = state.calls.find((c) => c.method === "chat.createChannel")?.args.at(-1) as {
      members?: unknown[];
    };
    expect(created.members).toHaveLength(all);
  });

  test("after a search it ticks only the rows shown; one row alone has no button", async () => {
    const { dialog } = await openCreate();
    expect(boxes(dialog)).toHaveLength(3);
    const search = within(dialog).getByRole("searchbox", { name: "Buscar pessoa ou agente" });
    await act(async () => fireEvent.change(search, { target: { value: "João" } }));
    expect(boxes(dialog)).toHaveLength(1);
    expect(within(dialog).queryByRole("button", { name: "Marcar todos" })).toBeNull();
    await act(async () => fireEvent.change(search, { target: { value: "" } }));
    await click(boxes(dialog)[0] as HTMLElement);
    await click(within(dialog).getByRole("button", { name: "Marcar todos" }));
    expect(ticked(dialog)).toHaveLength(3);
  });

  test("more people than a channel starts with (200): no Marcar todos, since the channel couldn't be created", async () => {
    const base = seedState();
    const many = Array.from({ length: 201 }, (_, n) => ({
      ...(base.members[1] as (typeof base.members)[number]),
      userId: `u-extra-${n}`,
      name: `Pessoa ${n}`,
      email: `pessoa${n}@example.com`,
      handle: `pessoa${n}`,
    }));
    const { dialog } = await openCreate({ ...base, members: [...base.members, ...many] });
    expect(within(dialog).queryByRole("button", { name: "Marcar todos" })).toBeNull();
    // A search narrow enough brings it back.
    const search = within(dialog).getByRole("searchbox", { name: "Buscar pessoa ou agente" });
    await act(async () => fireEvent.change(search, { target: { value: "Pessoa 19" } }));
    await click(within(dialog).getByRole("button", { name: "Marcar todos" }));
    expect(ticked(dialog)).toHaveLength(boxes(dialog).length);
  });
});
