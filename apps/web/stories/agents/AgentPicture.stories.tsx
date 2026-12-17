import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { ADA_ID, ORG_ID, screen } from "../app";
import { press } from "../plays";

/** An agent's picture (ADR 0314): its face on its page opens a photo picker with a shortcut to Settings. */
const meta = {
  title: "Web/Agents/Agent picture",
  parameters: {
    covers: { route: "/org/$orgId/agents/$agentId/", files: ["components/AgentPicture.tsx"] },
  },
} satisfies Meta;
export default meta;

const page = () => within(document.body);
const agentPage = `/org/${ORG_ID}/agents/${ADA_ID}`;

/** Opens the popover from the face, then the tab named `tab`. */
async function open(tab?: string) {
  await press("Change Ada's picture");
  await page().findByRole("dialog", { name: "Ada's picture" }, { timeout: 5000 });
  if (tab) await press(tab, "tab");
}

/** A made-up picture for the fake image model: a fox's head drawn in a few shapes, square. */
function drawnFox() {
  const side = 384;
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  const sky = c.createLinearGradient(0, 0, 0, side);
  sky.addColorStop(0, "#f6e7c8");
  sky.addColorStop(1, "#e9c79a");
  c.fillStyle = sky;
  c.fillRect(0, 0, side, side);
  const shape = (color: string, points: [number, number][]) => {
    c.fillStyle = color;
    c.beginPath();
    for (const [i, [x, y]] of points.entries()) (i ? c.lineTo : c.moveTo).call(c, x, y);
    c.closePath();
    c.fill();
  };
  shape("#d9622b", [
    [70, 60],
    [160, 150],
    [224, 150],
    [314, 60],
    [320, 230],
    [192, 330],
    [64, 230],
  ]);
  shape("#fbf3e6", [
    [110, 230],
    [192, 330],
    [274, 230],
    [192, 262],
  ]);
  shape("#2d3a2e", [
    [178, 300],
    [206, 300],
    [192, 318],
  ]);
  c.fillStyle = "#2d3a2e";
  for (const x of [148, 236]) {
    c.beginPath();
    c.arc(x, 214, 11, 0, Math.PI * 2);
    c.fill();
  }
  // Its green scarf.
  shape("#3f7d4e", [
    [92, 300],
    [292, 300],
    [300, 352],
    [84, 352],
  ]);
  const url = canvas.toDataURL("image/png");
  return { imageBase64: url.slice(url.indexOf(",") + 1), contentType: "image/png" };
}

/** The photo picker in Settings leaves the symbol editor on the page. */
export const InSettings: StoryObj = screen(`${agentPage}?tab=settings`, { play: () => open() });

/** Generate: a description, the model that will make it named under it. */
export const Generate: StoryObj = screen(agentPage, {
  play: async () => {
    await open("Generate");
    await userEvent.type(
      await page().findByRole("textbox", { name: "Describe the picture" }),
      "A fox in a green scarf, flat illustration",
    );
  },
});

/** Generate, once the picture is made: shown as it will show, kept only with Use this picture. */
export const GenerateMade: StoryObj = screen(agentPage, {
  state: (s: FakeState) => {
    const made = drawnFox();
    if (made) s.pictureMade = made;
    return s;
  },
  play: async () => {
    await open("Generate");
    await userEvent.type(
      await page().findByRole("textbox", { name: "Describe the picture" }),
      "A fox in a green scarf",
    );
    await press("Generate");
    await page().findByRole("img", { name: "The picture as it will show" }, { timeout: 5000 });
  },
});

/** Generate with no key for an image AI: it says so and leads to where keys are added. */
export const GenerateNoKey: StoryObj = screen(agentPage, {
  state: (s: FakeState) => {
    s.pictureModel = null;
    return s;
  },
  play: async () => {
    await open("Generate");
    await page().findByRole("button", { name: "Add a key" }, { timeout: 5000 });
  },
});

/** Upload: drag, drop or paste an image, or pick one. */
export const Upload: StoryObj = screen(agentPage, { play: () => open("Upload") });
