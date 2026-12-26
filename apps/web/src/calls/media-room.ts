import type { CallJoinRoom } from "@agenteschat/client";
import { RAW_SOUND } from "@agenteschat/client/lib/call-audio";
import { parseCallIdentity } from "@agenteschat/client/lib/call-card";
import {
  CAMERA_TOPIC,
  CAPTIONS_TOPIC,
  FACE_TOPIC,
  packetJson,
  parseCaption,
  parseFaceEvent,
  rmsOfBytes,
} from "@agenteschat/client/lib/call-faces";
import { SIGNAL_GRACE_MS } from "@agenteschat/client/lib/call-reconnect";
import { activityOf, handValue, marksOfAttributes } from "@agenteschat/client/lib/call-room";
import type { CallMember } from "@agenteschat/client/lib/call-store";
import { followLevel } from "@agenteschat/ui/agent/engine";
import {
  DisconnectReason,
  type LocalVideoTrack,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";
import type { CameraTrack } from "./backgrounds";
import { turnCamera } from "./camera";
import type { CameraPreview } from "./camera-preview";
import {
  type CallMedia,
  CallMediaError,
  type CallMediaHandlers,
  type CallMediaOptions,
  type CallMediaStatus,
  isMicBlocked,
  savedAudio,
  savedBackground,
  savedCamera,
} from "./media";

/** How often voices' levels are measured (ms). */
const LEVEL_EVERY_MS = 20;

export function memberOf(p: Participant): CallMember | null {
  const who = parseCallIdentity(p.identity);
  if (!who) return null;
  const agent = who.kind === "agent";
  const marks = marksOfAttributes(p.attributes);
  return {
    identity: p.identity,
    kind: who.kind,
    id: who.id,
    speaking: p.isSpeaking,
    micOn: p.isMicrophoneEnabled,
    cameraOn: agent ? marks.camera : p.isCameraEnabled,
    // An agent shows its computer's live view instead of a track (the voice service sets `screen` when asked).
    screenOn: agent ? marks.screen : p.isScreenShareEnabled,
    scene: agent ? marks.scene : null,
    activity: agent ? activityOf(p.attributes.state) : null,
    voice: agent ? (p.attributes.voice === "capped" ? "capped" : "on") : null,
    hand: marks.hand,
    quiet: agent && marks.quiet,
    reconnecting: false,
    weak: !agent && marks.weak,
  };
}

/** Why the room let go of me, for what comes next: final, the room gone, or a connection worth rejoining. */
function closedBy(reason: DisconnectReason | undefined): CallMediaStatus {
  // Taken out or let go for my newer device: the provider reads the call to tell which. A media server left to itself
  // swaps two sessions under one identity, which is always my other device.
  if (reason === DisconnectReason.PARTICIPANT_REMOVED) return "removed";
  if (reason === DisconnectReason.DUPLICATE_IDENTITY) return "moved";
  if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED) return "gone";
  return "lost";
}

/** Joins the call's room on the media server: everyone's audio plays, my mic publishes, faces and captions arrive. */
export async function connectRoom(
  join: CallJoinRoom,
  options: { on: CallMediaHandlers } & Pick<CallMediaOptions, "signal" | "mic" | "rawSound">,
): Promise<CallMedia> {
  const { on, signal } = options;
  // The room opens the microphone itself, on the first `setMic`: one opened early for it closes.
  void options.mic?.track.then((track) => track.stop()).catch(() => {});
  // The room's own page-leave also listens to `beforeunload`, which a download's click fires while the page stays:
  // only the page really going (`pagehide`, below) lets go of the room.
  const { input, output } = savedAudio();
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    disconnectOnPageLeave: false,
    // Voice isolation as on the sfu path, pinned: livekit-client asks for it by default today, and a call needs it.
    audioCaptureDefaults: {
      ...(options.rawSound ? RAW_SOUND : { voiceIsolation: true }),
      ...(input ? { deviceId: input } : {}),
    },
    ...(output ? { audioOutput: { deviceId: output } } : {}),
    videoCaptureDefaults: { deviceId: savedCamera() ?? undefined },
  });
  const audio = new Map<string, HTMLMediaElement>();
  const meters = new Map<
    string,
    { analyser: AnalyserNode; bytes: Uint8Array<ArrayBuffer>; ref: { current: number } }
  >();
  const levels = new Map<string, { current: number }>();
  let ctx: AudioContext | null = null;
  let leaving = false;

  const levelRef = (identity: string) => {
    let ref = levels.get(identity);
    if (!ref) {
      ref = { current: 0 };
      levels.set(identity, ref);
    }
    return ref;
  };
  const publish = () => {
    const list = [room.localParticipant, ...room.remoteParticipants.values()].flatMap((p) => memberOf(p) ?? []);
    on.members(list);
  };
  const meter = (track: RemoteTrack, p: RemoteParticipant) => {
    if (!p.identity.startsWith("a:")) return;
    try {
      ctx ??= new AudioContext();
      const source = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      meters.set(track.sid ?? p.identity, {
        analyser,
        bytes: new Uint8Array(new ArrayBuffer(analyser.fftSize)),
        ref: levelRef(p.identity),
      });
    } catch {
      // No level meter in this browser: the face still shows Speaking from the agent's state.
    }
  };
  let signalLost: ReturnType<typeof setTimeout> | undefined;
  const signalBack = () => {
    clearTimeout(signalLost);
    signalLost = undefined;
  };
  const ticker = setInterval(() => {
    for (const m of meters.values()) {
      m.analyser.getByteTimeDomainData(m.bytes);
      m.ref.current = followLevel(m.ref.current, rmsOfBytes(m.bytes), LEVEL_EVERY_MS);
    }
  }, LEVEL_EVERY_MS);

  room
    .on(RoomEvent.ParticipantConnected, publish)
    .on(RoomEvent.ParticipantDisconnected, publish)
    .on(RoomEvent.ParticipantAttributesChanged, publish)
    .on(RoomEvent.TrackMuted, (pub, p) => {
      if (p === room.localParticipant && pub.source === Track.Source.Microphone) on.micOff();
      publish();
    })
    .on(RoomEvent.TrackUnmuted, publish)
    .on(RoomEvent.LocalTrackPublished, publish)
    .on(RoomEvent.LocalTrackUnpublished, (pub) => {
      // Also the browser's own Stop sharing.
      if (pub.source === Track.Source.ScreenShare) on.videoEnded("screen");
      publish();
    })
    .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
      if (speakers.some((s) => s.identity === room.localParticipant.identity)) on.speaking();
      publish();
    })
    .on(RoomEvent.TrackSubscribed, (track, _pub, p) => {
      if (track.kind === Track.Kind.Audio) {
        const el = track.attach();
        el.hidden = true;
        document.body.append(el);
        audio.set(track.sid ?? p.identity, el);
        meter(track, p);
      }
      publish();
    })
    .on(RoomEvent.TrackUnsubscribed, (track, _pub, p) => {
      const key = track.sid ?? p.identity;
      for (const el of track.detach()) el.remove();
      audio.delete(key);
      meters.delete(key);
      publish();
    })
    .on(RoomEvent.DataReceived, (payload, p, _kind, topic) => {
      // Faces and captions come from the agents' side only: a person's packets can't put words in anyone's mouth.
      if (!p || parseCallIdentity(p.identity)?.kind !== "agent") return;
      const data = packetJson(payload);
      if (topic === FACE_TOPIC) {
        const event = parseFaceEvent(data);
        if (event) on.face(p.identity, event);
      } else if (topic === CAPTIONS_TOPIC) {
        const caption = parseCaption(data);
        if (caption) on.caption(caption);
      }
    })
    .on(RoomEvent.SignalReconnecting, () => {
      signalLost ??= setTimeout(() => on.status("reconnecting"), SIGNAL_GRACE_MS);
    })
    .on(RoomEvent.Reconnecting, () => {
      signalBack();
      on.status("reconnecting");
    })
    .on(RoomEvent.Reconnected, () => {
      signalBack();
      on.status("connected");
      publish();
    })
    .on(RoomEvent.Disconnected, (reason) => {
      signalBack();
      if (!leaving) on.status(closedBy(reason));
    });

  const pageLeave = () => media.disconnect();
  const cleanup = () => {
    window.removeEventListener("pagehide", pageLeave);
    signalBack();
    clearInterval(ticker);
    for (const el of audio.values()) el.remove();
    audio.clear();
    meters.clear();
    void ctx?.close().catch(() => {});
  };

  const abandon = () => void room.disconnect();
  signal?.addEventListener("abort", abandon, { once: true });
  try {
    if (signal?.aborted) throw new CallMediaError("connect");
    await room.connect(join.url, join.token);
    if (signal?.aborted) throw new CallMediaError("connect");
  } catch {
    signal?.removeEventListener("abort", abandon);
    leaving = true;
    void room.disconnect();
    cleanup();
    throw new CallMediaError("connect");
  }
  signal?.removeEventListener("abort", abandon);
  await room.startAudio().catch(() => {});
  publish();

  let background = savedBackground();
  let preview: CameraPreview | null = null;
  // The cut-out lives on the camera's own track, across off and on; `turnCamera` attaches it on the first turn-on.
  // A camera turned off has a stopped track, which takes no new cut-out: the pick waits for it to turn back on.
  const applyBackground = async () => {
    const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as
      | (CameraTrack & { isMuted: boolean })
      | undefined;
    if (!track || track.isMuted || (background.kind === "off" && !track.getProcessor())) return;
    const { applyBackground: apply } = await import("./backgrounds");
    await apply(track, background);
  };

  const media: CallMedia = {
    async setMic(next) {
      try {
        await room.localParticipant.setMicrophoneEnabled(next);
      } catch (error) {
        throw isMicBlocked(error) ? new CallMediaError("mic_blocked") : error;
      } finally {
        publish();
      }
    },
    async setCamera(next) {
      const published = room.localParticipant.getTrackPublication(Track.Source.Camera) !== undefined;
      await turnCamera(
        room.localParticipant,
        next,
        published,
        background,
        async (b) => (await import("./backgrounds")).processorFor(b),
        options.on.backgroundFailed,
      ).finally(publish);
      // Back on: a background picked while it was off goes on now.
      if (next && published) await applyBackground().catch(options.on.backgroundFailed);
    },
    async setBackground(next) {
      background = next;
      await Promise.all([applyBackground(), preview?.setBackground(next)]);
    },
    async previewCamera(el) {
      const { openCameraPreview } = await import("./camera-preview");
      const mine = await openCameraPreview(el, savedCamera(), background);
      preview = mine;
      return () => {
        if (preview === mine) preview = null;
        mine.stop();
      };
    },
    async setCameraDevice(deviceId) {
      // Also the room's default for the camera's next turn-on.
      await Promise.all([room.switchActiveDevice("videoinput", deviceId, false), preview?.setDevice(deviceId)]);
    },
    async setScreen(next) {
      await room.localParticipant.setScreenShareEnabled(next, { audio: false }).finally(publish);
    },
    attachVideo(identity, source, el) {
      // The tile shows as soon as the camera is on, often before its track arrives here: attach it when it does.
      let track: Track | undefined;
      const tryAttach = () => {
        if (track) return;
        const p =
          identity === room.localParticipant.identity ? room.localParticipant : room.remoteParticipants.get(identity);
        track = p?.getTrackPublication(source === "screen" ? Track.Source.ScreenShare : Track.Source.Camera)?.track;
        if (track && source === "plain") {
          // The camera's own picture: `mediaStreamTrack` is the cut-out's while one runs.
          // biome-ignore lint/complexity/useLiteralKeys: protected, open only by its key
          el.srcObject = new MediaStream([(track as LocalVideoTrack)["_mediaStreamTrack"]]);
        } else if (track) track.attach(el);
        else if (source === "plain" && preview) el.srcObject = new MediaStream([preview.plain()]);
      };
      tryAttach();
      room.on(RoomEvent.TrackSubscribed, tryAttach).on(RoomEvent.LocalTrackPublished, tryAttach);
      return () => {
        room.off(RoomEvent.TrackSubscribed, tryAttach).off(RoomEvent.LocalTrackPublished, tryAttach);
        if (source === "plain") el.srcObject = null;
        else track?.detach(el);
      };
    },
    async setAgentCamera(agentId, on) {
      const data = new TextEncoder().encode(JSON.stringify({ agentId, on }));
      await room.localParticipant.publishData(data, { reliable: true, topic: CAMERA_TOPIC });
    },
    level: levelRef,
    setVolume(identity, volume) {
      room.remoteParticipants.get(identity)?.setVolume(volume);
    },
    async setHand(up) {
      await room.localParticipant.setAttributes({ hand: handValue(up, Date.now()) }).finally(publish);
    },
    async setDevice(kind, deviceId) {
      await room.switchActiveDevice(kind, deviceId ?? "default");
    },
    async rtt() {
      const ms = room.localParticipant.engine.client.rtt;
      return ms > 0 ? ms : null;
    },
    disconnect() {
      leaving = true;
      preview?.stop();
      cleanup();
      void room.disconnect();
    },
  };
  window.addEventListener("pagehide", pageLeave);
  return media;
}
