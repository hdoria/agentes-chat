import { afterEach, describe, expect, mock, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { SIGNAL_GRACE_MS } from "@agenteschat/client/lib/call-reconnect";
import * as mediaLib from "livekit-client";
import type { CallMediaHandlers, CallMediaStatus } from "../src/calls/media";

/** The media library's room, as far as `connectRoom` reads it: options kept, events fired by the test. */
class FakeRoom {
  static last: FakeRoom | null = null;
  readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  /** My camera: published once turned on, its track stopped (muted) while it is off. */
  camera: { track: { isMuted: boolean; getProcessor(): unknown } } | undefined;
  readonly localParticipant = {
    identity: "u:u-me",
    attributes: {},
    isSpeaking: false,
    getTrackPublication: (source: string) => (source === mediaLib.Track.Source.Camera ? this.camera : undefined),
    setCameraEnabled: async (on: boolean) => {
      this.camera ??= { track: { isMuted: false, getProcessor: () => undefined } };
      this.camera.track.isMuted = !on;
    },
  };
  readonly remoteParticipants = new Map();
  disconnects = 0;
  constructor(readonly options: Record<string, unknown>) {
    FakeRoom.last = this;
  }
  on(event: string, fn: (...args: unknown[]) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]);
    return this;
  }
  off() {
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of this.listeners.get(event) ?? []) fn(...args);
  }
  async connect() {}
  async startAudio() {}
  async disconnect() {
    this.disconnects++;
  }
}

mock.module("livekit-client", () => ({ ...mediaLib, Room: FakeRoom }));
/** The backgrounds put on my camera's track, in order. */
const applied: string[] = [];
mock.module("../src/calls/backgrounds", () => ({
  applyBackground: async (_track: unknown, b: { id: string }) => void applied.push(b.id),
  processorFor: async () => ({}),
}));
const { connectRoom } = await import("../src/calls/media-room");

const statuses: CallMediaStatus[] = [];
const on: CallMediaHandlers = {
  members: () => {},
  face: () => {},
  caption: () => {},
  status: (s) => void statuses.push(s),
  speaking: () => {},
  micOff: () => {},
  backgroundFailed: () => {},
  mutedSpeech: () => {},
  videoEnded: () => {},
  micTrouble: () => {},
  noiseFellBack: () => {},
  link: () => {},
};
const join = {
  kind: "room",
  url: "wss://media.example.com",
  token: "t",
  expiresAt: "2026-12-17T10:00:00.000Z",
} as const;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  statuses.length = 0;
  applied.length = 0;
  localStorage.clear();
});

describe("the call's room", () => {
  test("a download's beforeunload keeps the call; only the page going lets go of it", async () => {
    const media = await connectRoom(join as never, { on });
    const room = FakeRoom.last as FakeRoom;
    expect(room.options.disconnectOnPageLeave).toBe(false);
    window.dispatchEvent(new Event("beforeunload"));
    expect(room.disconnects).toBe(0);
    window.dispatchEvent(new Event("pagehide"));
    expect(room.disconnects).toBe(1);
    // Let go once: a second page leave finds nothing to drop.
    window.dispatchEvent(new Event("pagehide"));
    expect(room.disconnects).toBe(1);
    media.disconnect();
  });

  test("the signal gone past the grace, media still up, shows Reconnecting; back, the call is connected", async () => {
    const media = await connectRoom(join as never, { on });
    const room = FakeRoom.last as FakeRoom;
    room.emit(mediaLib.RoomEvent.SignalReconnecting);
    await wait(SIGNAL_GRACE_MS - 500);
    expect(statuses).toEqual([]);
    await wait(700);
    expect(statuses).toEqual(["reconnecting"]);
    room.emit(mediaLib.RoomEvent.Reconnected);
    expect(statuses).toEqual(["reconnecting", "connected"]);
    media.disconnect();
  });

  test("a signal blip shorter than the grace shows nothing", async () => {
    const media = await connectRoom(join as never, { on });
    const room = FakeRoom.last as FakeRoom;
    room.emit(mediaLib.RoomEvent.SignalReconnecting);
    await wait(100);
    room.emit(mediaLib.RoomEvent.Reconnected);
    await wait(SIGNAL_GRACE_MS);
    expect(statuses).toEqual(["connected"]);
    media.disconnect();
  });

  test("a background picked with the camera off waits for it, and goes on when the camera does", async () => {
    let failed = 0;
    const media = await connectRoom(join as never, { on: { ...on, backgroundFailed: () => void failed++ } });
    await media.setCamera(true);
    await media.setCamera(false);
    // The track turned off is stopped: nothing is put on it, and the pick is no failure.
    await media.setBackground({ id: "blur-strong", kind: "blur", radius: 20 } as never);
    expect(applied).toEqual([]);
    await media.setCamera(true);
    expect(applied).toEqual(["blur-strong"]);
    expect(failed).toBe(0);
    media.disconnect();
  });
});
