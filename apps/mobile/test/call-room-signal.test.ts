import { afterEach, expect, mock, test } from "bun:test";
import { SIGNAL_GRACE_MS } from "@agenteschat/client/lib/call-reconnect";
import * as mediaLib from "livekit-client";

/** The media library's room, as far as `connectRoom` reads it: events fired by the test. */
class FakeRoom {
  static last: FakeRoom | null = null;
  static micFails = false;
  disconnects = 0;
  readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  readonly camera = {
    restarts: [] as unknown[],
    restartTrack: async (o: unknown) => void this.camera.restarts.push(o),
  };
  readonly localParticipant = {
    identity: "u:u-me",
    attributes: {},
    isSpeaking: false,
    getTrackPublication: () => ({ videoTrack: this.camera }),
    setMicrophoneEnabled: async () => {
      if (FakeRoom.micFails) throw new Error("mic busy");
    },
  };
  readonly remoteParticipants = new Map();
  constructor() {
    FakeRoom.last = this;
  }
  on(event: string, fn: (...args: unknown[]) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of this.listeners.get(event) ?? []) fn(...args);
  }
  removeAllListeners() {
    this.listeners.clear();
    return this;
  }
  async connect() {}
  async disconnect() {
    this.disconnects++;
    this.emit(mediaLib.RoomEvent.Disconnected);
  }
}

mock.module("livekit-client", () => ({ ...mediaLib, Room: FakeRoom }));
// Every export the app takes from it: bun's module mocks are shared by the test files a worker runs.
mock.module("@livekit/react-native", () => ({
  registerGlobals: () => {},
  AudioSession: {
    configureAudio: async () => {},
    startAudioSession: async () => {},
    stopAudioSession: async () => {},
    setAppleAudioConfiguration: async () => {},
    selectAudioOutput: async () => {},
  },
  AndroidAudioTypePresets: { communication: {} },
  VideoView: () => null,
}));
mock.module("../src/features/calls/audio-route", () => ({
  routeToSpeaker: async () => {},
  startCallAudioSession: async () => {},
  stopCallAudioSession: async () => {},
}));
const { connectRoom } = await import("../src/features/calls/room");

const statuses: string[] = [];
const handlers = {
  onMembers: () => {},
  onLocalSpeech: () => {},
  onData: () => {},
  onStatus: (s: string) => void statuses.push(s),
  onMicOff: () => {},
  onLink: () => {},
  onMicTrouble: () => {},
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  statuses.length = 0;
  FakeRoom.micFails = false;
});

test("the phone's call: its signal gone past the grace, media still up, shows Reconnecting; back, connected", async () => {
  const control = await connectRoom({ url: "wss://media.example.com", token: "t", mic: false, muted: false }, handlers);
  const room = FakeRoom.last as FakeRoom;
  expect(statuses).toEqual(["connected"]);
  room.emit(mediaLib.RoomEvent.SignalReconnecting);
  await wait(SIGNAL_GRACE_MS - 500);
  expect(statuses).toEqual(["connected"]);
  await wait(700);
  expect(statuses).toEqual(["connected", "reconnecting"]);
  room.emit(mediaLib.RoomEvent.Reconnected);
  expect(statuses).toEqual(["connected", "reconnecting", "connected"]);
  await control.disconnect();
});

test("the phone's call: a signal blip shorter than the grace shows nothing", async () => {
  const control = await connectRoom({ url: "wss://media.example.com", token: "t", mic: false, muted: false }, handlers);
  const room = FakeRoom.last as FakeRoom;
  room.emit(mediaLib.RoomEvent.SignalReconnecting);
  await wait(100);
  room.emit(mediaLib.RoomEvent.Reconnected);
  await wait(SIGNAL_GRACE_MS);
  expect(statuses).toEqual(["connected", "connected"]);
  await control.disconnect();
});

test("the phone's call: switching camera restarts the track facing the other way (its saved constraints, kept through off and on)", async () => {
  const control = await connectRoom({ url: "wss://media.example.com", token: "t", mic: false, muted: false }, handlers);
  const room = FakeRoom.last as FakeRoom;
  await control.setFacing("environment");
  expect(room.camera.restarts).toEqual([{ facingMode: "environment" }]);
  await control.disconnect();
});

test("the phone's call: faces and captions count only from an agent; a person's packets are dropped", async () => {
  const heard: string[] = [];
  const control = await connectRoom(
    { url: "wss://media.example.com", token: "t", mic: false, muted: false },
    {
      ...handlers,
      onData: (topic: string, from: string) => void heard.push(`${topic}:${from}`),
    },
  );
  const room = FakeRoom.last as FakeRoom;
  const bytes = new TextEncoder().encode("{}");
  room.emit(mediaLib.RoomEvent.DataReceived, bytes, { identity: "a:ada" }, undefined, "captions");
  room.emit(mediaLib.RoomEvent.DataReceived, bytes, { identity: "u:mallory" }, undefined, "captions");
  room.emit(mediaLib.RoomEvent.DataReceived, bytes, { identity: "u:mallory" }, undefined, "face");
  expect(heard).toEqual(["captions:a:ada"]);
  await control.disconnect();
});

test("the phone's call: a join that fails after connecting leaves the room, quietly", async () => {
  FakeRoom.micFails = true;
  await expect(
    connectRoom({ url: "wss://media.example.com", token: "t", mic: true, muted: false }, handlers),
  ).rejects.toThrow("mic busy");
  expect((FakeRoom.last as FakeRoom).disconnects).toBe(1);
  expect(statuses).toEqual([]);
});

test("the phone's call: a mute made here (the call on hold) isn't told as an admin's; an admin's is, once", async () => {
  let muted = 0;
  const control = await connectRoom(
    { url: "wss://media.example.com", token: "t", mic: true, muted: false },
    { ...handlers, onMicOff: () => void muted++ },
  );
  const room = FakeRoom.last as FakeRoom;
  const mic = { source: mediaLib.Track.Source.Microphone };
  await control.setMic(false);
  room.emit(mediaLib.RoomEvent.TrackMuted, mic, room.localParticipant);
  expect(muted).toBe(0);
  await control.setMic(true);
  room.emit(mediaLib.RoomEvent.TrackMuted, mic, room.localParticipant);
  room.emit(mediaLib.RoomEvent.TrackMuted, mic, room.localParticipant);
  expect(muted).toBe(1);
  await control.disconnect();
});
