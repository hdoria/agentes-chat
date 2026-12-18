import { expect, test } from "bun:test";
import { createProductAnalyticsSender } from "../src/product-analytics";
import type { PushMessage } from "../src/push";
import { createRelayPushSender, type RelayCredentials } from "../src/push-relay";

/**
 * An address with a long run of slashes that doesn't end it: `/\/+$/` reads the run again from each of its slashes,
 * so its time grows with the square of the run (about 3.5 s at this length). Trimmed from the end, it is one pass.
 */
const SLASH_FLOOD = `https://relay.example${"/".repeat(100_000)}x`;
/** Far above one pass over the flood on a busy runner, far below the quadratic read. */
const IN_TIME_MS = 200;

/** A fetch that answers `body` as JSON and keeps the addresses it was asked for. */
function recording(body: unknown, status = 200) {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return Response.json(body, { status });
  }) as unknown as typeof fetch;
  return { urls, fetchFn };
}

/** An Android message with a token shaped like Firebase's, so it reaches the relay. */
const MESSAGE: PushMessage = {
  to: `phone-0001:APA91b${"a".repeat(140)}`,
  platform: "android",
  title: "Oi",
  body: "Tudo certo?",
  data: { orgId: "o", kind: "mention", notificationId: "n1" },
};

function noCredentials(): RelayCredentials {
  return { get: async () => null, save: async () => {}, clear: async () => {} };
}

// Guards 9baef3abfe: the relay's address comes from the server's config; trimming it must stay linear, and every
// slash it ends with must go, so no request carries `//` before its path.
test("the push relay's address loses all its trailing slashes, and a long run of slashes inside it is read in time", async () => {
  const relay = recording({ instanceId: "00000000-0000-7000-8000-000000000001", secret: "s" }, 201);
  const sender = createRelayPushSender({
    url: "https://relay.example/api/push-relay/v1///",
    credentials: noCredentials(),
    fetch: relay.fetchFn,
  });
  // The send fails on the fake's answer; only the address it registered at matters here.
  await sender.send([MESSAGE]).catch(() => {});
  expect(relay.urls[0]).toBe("https://relay.example/api/push-relay/v1/instances");

  const started = performance.now();
  const flood = recording({ instanceId: "00000000-0000-7000-8000-000000000002", secret: "s" }, 201);
  const slow = createRelayPushSender({ url: SLASH_FLOOD, credentials: noCredentials(), fetch: flood.fetchFn });
  expect(performance.now() - started).toBeLessThan(IN_TIME_MS);
  await slow.send([MESSAGE]).catch(() => {});
  expect(flood.urls[0]).toBe(`${SLASH_FLOOD}/instances`);
});

// Guards a725fae94a: the collector's address loses its trailing slashes in linear time before `/t/<call>` is added.
test("a tracker call goes to the collector's address without its trailing slashes, and a long run of slashes is read in time", async () => {
  const from = { ip: null, userAgent: null };
  const plain = recording({});
  await createProductAnalyticsSender({ url: "https://collector.example/v1//", key: null }, plain.fetchFn)?.forward(
    "e",
    {},
    from,
  );
  expect(plain.urls).toEqual(["https://collector.example/v1/t/e"]);

  const flood = recording({});
  const started = performance.now();
  await createProductAnalyticsSender({ url: SLASH_FLOOD, key: null }, flood.fetchFn)?.forward("e", {}, from);
  expect(performance.now() - started).toBeLessThan(IN_TIME_MS);
  expect(flood.urls).toEqual([`${SLASH_FLOOD}/t/e`]);
});
