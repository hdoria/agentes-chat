import { expect, test } from "bun:test";
import { createSpeechEngine, type SpeechFetch, silentWav } from "../src/speech";

/** The name of the file a recording of `contentType` reaches an OpenAI-shaped provider under. */
async function sentName(contentType: string): Promise<string | undefined> {
  let form: FormData | undefined;
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    form = init?.body as FormData;
    return Response.json({ text: "oi" });
  }) as unknown as SpeechFetch;
  const engine = createSpeechEngine("openai", { apiKey: "fake-key" }, { fetch, sleep: async () => {} });
  await engine?.file({ audio: silentWav(), contentType, language: "pt", terms: [] });
  return (form?.get("file") as File | null)?.name;
}

// Guards dfd5eb5f77: providers refuse a file by its name before reading it. A recording whose type we know but they
// don't take (AAC, AMR) used to go as `voice.aac` or `voice.amr` and was refused; it goes under m4a, the apps' usual
// name, and the types they take keep their own.
test("a recording reaches a speech provider only under a name it takes", async () => {
  expect(await sentName("audio/amr")).toBe("voice.m4a");
  expect(await sentName("audio/aac")).toBe("voice.m4a");
  expect(await sentName("application/octet-stream")).toBe("voice.m4a");
  expect(await sentName("audio/ogg; codecs=opus")).toBe("voice.ogg");
  expect(await sentName("audio/mpeg")).toBe("voice.mp3");
  expect(await sentName("audio/webm")).toBe("voice.webm");
  expect(await sentName("audio/x-wav")).toBe("voice.wav");
});
