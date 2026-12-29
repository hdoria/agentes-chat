import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { and, eq, schema } from "@agenteschat/db";
import { enableSvgRasterizer, setSvgRasterizer } from "@agenteschat/engine";
import { fakeImagePng } from "@agenteschat/providers/testing";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/** An agent's picture over HTTP (ADR 0314): its routes, who may, and the picture riding on the agents' look. */

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
});
afterEach(() => t.close());

/** A small real PNG, different for each `seed`. */
const png = (seed: string) => ({
  imageBase64: Buffer.from(fakeImagePng(seed)).toString("base64"),
  contentType: "image/png",
});

async function seeded() {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const base = `/api/app/organizations/${org.orgId}/agents/${org.agentId}/picture`;
  return { owner, org, base };
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = (CRC[(c ^ x) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

/** A `w`×`h` PNG in one colour that carries a camera's words (a tEXt chunk) and a place (an eXIf chunk). */
function photo(w: number, h: number) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set([30, 120, 200], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Comment\0Author: Ana, GPS -23.55 -46.63", "latin1")),
    chunk("eXIf", Buffer.from("MM\0*GPS-23.55", "latin1")),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A PNG's chunk types, in order, and its size. */
function pngOf(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: string[] = [];
  for (let i = 8; i + 8 <= bytes.length; i += 12 + view.getUint32(i))
    chunks.push(String.fromCharCode(...bytes.subarray(i + 4, i + 8)));
  return { chunks, width: view.getUint32(16), height: view.getUint32(20) };
}

type Look = { appearance: { color: string; eyes: string; accessory: string; picture?: string } | null };

test("the routes are in the API's description", async () => {
  const res = await t.app.request("/api/openapi.json");
  const paths = Object.keys(((await res.json()) as { paths: Record<string, unknown> }).paths);
  const at = "/app/organizations/{orgId}/agents/{agentId}/picture";
  expect(paths).toEqual(expect.arrayContaining([at, `${at}/generate`]));
});

test("its owner sets it, every member sees it on the agent and loads it, a member can't change it", async () => {
  const { owner, org, base } = await seeded();
  const put = await owner(base, { method: "PUT", json: png("first") });
  expect(put.status).toBe(200);
  const { appearance } = (await put.json()) as Look;
  const picture = appearance?.picture as string;
  expect(picture).toStartWith(`/api/app/agent-pictures/${org.orgId}/${org.agentId}/`);

  // It rides on the agent's look in the list every app reads.
  const ana = await joinByInvitation(t, owner, org.orgId, "ana@example.com");
  const { agents: list } = (await (await ana(`/api/app/organizations/${org.orgId}/agents`)).json()) as {
    agents: { id: string; appearance: Look["appearance"] }[];
  };
  expect(list.find((a) => a.id === org.agentId)?.appearance?.picture).toBe(picture);
  const served = await ana(picture);
  expect(served.status).toBe(200);
  expect(served.headers.get("content-type")).toStartWith("image/");
  expect((await ana(picture.replace(/\.(png|jpg)$/, ".sm.$1"))).status).toBe(200);

  // A member who neither owns nor manages it is refused, and the picture stays.
  expect((await ana(base, { method: "PUT", json: png("other") })).status).toBe(403);
  expect((await ana(base, { method: "DELETE" })).status).toBe(403);
  expect((await ana(`${base}/generate`, { json: { description: "a fox" } })).status).toBe(403);

  // Someone outside the workspace loads nothing.
  const zed = browser(t);
  await signUp(zed, "zed@example.com");
  expect((await zed(picture)).status).toBe(404);

  // Only JPEG or PNG, by its bytes.
  const svg = { imageBase64: Buffer.from("<svg/>").toString("base64"), contentType: "image/png" };
  const bad = await owner(base, { method: "PUT", json: svg });
  expect(bad.status).toBe(400);
  expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("agent_picture.type");
  expect((await owner(base, { method: "PUT", json: { ...png("webp"), contentType: "image/webp" } })).status).toBe(400);

  // Back to the symbol: the old address answers nothing, so the apps draw the symbol.
  const removed = await owner(base, { method: "DELETE" });
  expect(removed.status).toBe(200);
  expect(((await removed.json()) as Look).appearance?.picture).toBeUndefined();
  expect((await ana(picture)).status).toBe(404);
});

test("a new look from the agent's page drops the picture; null goes back to the default", async () => {
  const { owner, org, base } = await seeded();
  await owner(base, { method: "PUT", json: png("first") });
  const agentApi = `/api/app/organizations/${org.orgId}/agents/${org.agentId}`;
  const patched = await owner(agentApi, {
    method: "PATCH",
    json: { appearance: { color: "rose", eyes: "dots", accessory: "crown" } },
  });
  expect(patched.status).toBe(200);
  expect(((await patched.json()) as Look).appearance).toEqual({ color: "rose", eyes: "dots", accessory: "crown" });
  await owner(base, { method: "PUT", json: png("second") });
  const reset = await owner(agentApi, { method: "PATCH", json: { appearance: null } });
  expect(((await reset.json()) as Look).appearance).toBeNull();
});

test("generating: no image model says so; with one, a square made through the gateway and recorded", async () => {
  const { owner, org, base } = await seeded();
  const none = await owner(`${base}/generate`, { json: { description: "a fox in a scarf" } });
  expect(none.status).toBe(400);
  expect(((await none.json()) as { error: { code: string } }).error.code).toBe("agent_picture.no_image_model");

  await owner(`/api/app/organizations/${org.orgId}/credentials`, {
    json: { provider: "gemini", label: "pictures", apiKey: "AQ.gemini-test-key-1234" },
  });
  const made = await owner(`${base}/generate`, { json: { description: "a fox in a scarf" } });
  expect(made.status).toBe(200);
  const body = (await made.json()) as { imageBase64: string; contentType: string; model: string };
  expect(body.model).toBe("gemini-nano-banana-2.1");
  const [row] = await t.db
    .select()
    .from(schema.usageRecords)
    .where(and(eq(schema.usageRecords.orgId, org.orgId), eq(schema.usageRecords.kind, "image")));
  expect(row).toMatchObject({ agentId: org.agentId, provider: "gemini" });

  // Using it is an upload like any other.
  const used = await owner(base, {
    method: "PUT",
    json: { imageBase64: body.imageBase64, contentType: body.contentType },
  });
  expect(used.status).toBe(200);
});

afterAll(() => setSvgRasterizer(null));

test("an upload is drawn again at the sizes the apps draw, square, with nothing of the file sent kept", async () => {
  expect(await enableSvgRasterizer()).toBe(true);
  const { owner, base } = await seeded();
  const sent = photo(600, 300);
  expect(pngOf(sent).chunks).toEqual(["IHDR", "tEXt", "eXIf", "IDAT", "IEND"]);
  const put = await owner(base, {
    method: "PUT",
    json: { imageBase64: sent.toString("base64"), contentType: "image/png" },
  });
  expect(put.status).toBe(200);
  const picture = ((await put.json()) as Look).appearance?.picture as string;
  for (const [file, side] of [
    [picture, 384],
    [picture.replace(/\.png$/, ".sm.png"), 128],
  ] as const) {
    const res = await owner(file);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("immutable");
    const bytes = new Uint8Array(await res.arrayBuffer());
    const drawn = pngOf(bytes);
    expect([drawn.width, drawn.height]).toEqual([side, side]);
    expect(drawn.chunks).not.toContain("tEXt");
    expect(drawn.chunks).not.toContain("eXIf");
    expect(Buffer.from(bytes).toString("latin1")).not.toContain("Ana");
    expect(Buffer.from(bytes).toString("latin1")).not.toContain("GPS");
  }
});

test("too large, a lie about its type, or bytes that are no image: refused with the reason, nothing changes", async () => {
  const { owner, org, base } = await seeded();
  const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
  const big = Buffer.concat([photo(8, 8), Buffer.alloc(2 * 1024 * 1024)]);
  const tooLarge = await owner(base, {
    method: "PUT",
    json: { imageBase64: big.toString("base64"), contentType: "image/png" },
  });
  expect(tooLarge.status).toBe(400);
  expect(await code(tooLarge)).toBe("agent_picture.too_large");
  const lie = await owner(base, {
    method: "PUT",
    json: { imageBase64: photo(8, 8).toString("base64"), contentType: "image/jpeg" },
  });
  expect(await code(lie)).toBe("agent_picture.type");
  const { agents } = (await (await owner(`/api/app/organizations/${org.orgId}/agents`)).json()) as {
    agents: { id: string; appearance: Look["appearance"] }[];
  };
  expect(agents.find((a) => a.id === org.agentId)?.appearance?.picture).toBeUndefined();
});

test("the model a picture would be made with: none without a key, the conservative one per provider", async () => {
  const { owner, org, base } = await seeded();
  const model = async () => ((await (await owner(`${base}/model`)).json()) as { model: unknown }).model;
  expect(await model()).toBeNull();
  await owner(`/api/app/organizations/${org.orgId}/credentials`, {
    json: { provider: "openai", label: "pictures", apiKey: "sk-test-openai-key-1234567890" },
  });
  // With OpenAI, the one it replaced its cheapest with, not the retiring GPT Image 2.
  expect(await model()).toEqual({ id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare" });
  const ana = await joinByInvitation(t, owner, org.orgId, "ana@example.com");
  expect((await ana(`${base}/model`)).status).toBe(403);
});
