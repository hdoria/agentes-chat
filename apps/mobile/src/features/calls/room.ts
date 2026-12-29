import { CAMERA_TOPIC } from "@agenteschat/client/lib/call-faces";
import { SIGNAL_GRACE_MS } from "@agenteschat/client/lib/call-reconnect";
import { handValue } from "@agenteschat/client/lib/call-room";
import { registerGlobals } from "@livekit/react-native";
import {
  DisconnectReason,
  type LocalParticipant,
  type LocalVideoTrack,
  type Participant,
  type RemoteParticipant,
  Room,
  RoomEvent,
  Track,
  type VideoTrack,
} from "livekit-client";
import { startCallAudioSession, stopCallAudioSession } from "./audio-route";
import { identityOf, roomMemberOf } from "./logic";
import type { CameraFacing, RoomControl, RoomHandlers } from "./room-sfu";

/**
 * The call's room on the media server (ADR 0297), through its audio and video library. Loaded only when a call starts
 * (`session.ts` requires it then), so a phone that never calls never sets the library up. Everything the screens need
 * leaves here as plain values (`RoomMember`) and video tracks, the same as the forwarding unit's room (`room-sfu.ts`).
 */

registerGlobals();

interface RoomInput {
  url: string;
  token: string;
  /** Whether this person allowed the microphone. Refused, the call is listen-only and never asks for it. */
  mic: boolean;
  /** It joins with the microphone off, to turn on later. */
  muted: boolean;
  /** As the forwarding unit's room takes them (`SfuRoomInput`). */
  speaker?: boolean;
  again?: boolean;
  signal?: AbortSignal;
  /** The media server gave this phone the person's seat, before its microphone opens. */
  onSeated?: () => void;
}

const decoder = new TextDecoder();

export async function connectRoom(o: RoomInput, h: RoomHandlers): Promise<RoomControl> {
  await startCallAudioSession({ speaker: o.speaker, again: o.again });
  const room = new Room({ adaptiveStream: true, dynacast: true });
  const all = (): Participant[] => [room.localParticipant, ...room.remoteParticipants.values()];
  const members = () => h.onMembers(all().map(roomMemberOf));
  for (const event of [
    RoomEvent.ParticipantConnected,
    RoomEvent.ParticipantDisconnected,
    RoomEvent.ActiveSpeakersChanged,
    RoomEvent.ParticipantAttributesChanged,
    RoomEvent.TrackSubscribed,
    RoomEvent.TrackUnsubscribed,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished,
  ])
    room.on(event, members);
  // The library tells a mute made here (the button, or the call on hold) as it tells one an admin made: only the second
  // is news, or a call back from hold would stay muted.
  let micWanted = o.mic && !o.muted;
  room.on(RoomEvent.TrackMuted, (pub: { source?: Track.Source }, p: Participant) => {
    if (p !== room.localParticipant || pub.source !== Track.Source.Microphone || !micWanted) return;
    micWanted = false;
    h.onMicOff();
  });
  room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
    if (speakers.some((s) => s.identity === room.localParticipant.identity)) h.onLocalSpeech();
  });
  room.on(
    RoomEvent.DataReceived,
    (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      // Faces and captions come from the agents' side only: a person's packets can't put words in anyone's mouth.
      if (!participant || !topic || identityOf(participant.identity)?.kind !== "agent") return;
      h.onData(topic, participant.identity, decoder.decode(payload));
    },
  );
  // The signal gone a while, the media still flowing: who joins, speaks or raises a hand no longer arrives.
  let signalLost: ReturnType<typeof setTimeout> | undefined;
  const signalBack = () => {
    clearTimeout(signalLost);
    signalLost = undefined;
  };
  room.on(RoomEvent.SignalReconnecting, () => {
    signalLost ??= setTimeout(() => h.onStatus("reconnecting"), SIGNAL_GRACE_MS);
  });
  room.on(RoomEvent.Reconnecting, () => {
    signalBack();
    h.onStatus("reconnecting");
  });
  room.on(RoomEvent.Reconnected, () => {
    signalBack();
    h.onStatus("connected");
    members();
  });
  room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
    signalBack();
    // The session of a drop worth a rejoin stays up for the next room: who gives up on the call ends it.
    // Taken out or let go for this person's newer device: the session reads the call to tell which. A media server left
    // to itself swaps two sessions under one identity, which is always the other device.
    if (reason === DisconnectReason.PARTICIPANT_REMOVED) h.onStatus("removed");
    else if (reason === DisconnectReason.DUPLICATE_IDENTITY) h.onStatus("moved");
    else
      h.onStatus(reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED ? "gone" : "lost");
  });
  const abort = () => void room.disconnect().catch(() => undefined);
  o.signal?.addEventListener("abort", abort, { once: true });
  const wanted = () => {
    if (o.signal?.aborted) throw new Error("Left while joining");
  };
  try {
    wanted();
    await room.connect(o.url, o.token);
    o.onSeated?.();
    wanted();
    if (o.mic && !o.muted) await room.localParticipant.setMicrophoneEnabled(true);
    wanted();
  } catch (error) {
    // A join that failed halfway leaves no room behind: the session never got a handle to disconnect it.
    room.removeAllListeners();
    await room.disconnect().catch(() => undefined);
    if (!o.again) await stopCallAudioSession();
    throw error;
  } finally {
    o.signal?.removeEventListener("abort", abort);
  }
  h.onStatus("connected");
  members();
  let facing: CameraFacing = "user";
  const videoTrackOf = (p: LocalParticipant | RemoteParticipant | undefined, source: Track.Source) =>
    (p?.getTrackPublication(source)?.videoTrack as VideoTrack | undefined) ?? null;
  return {
    setMic: async (on) => {
      micWanted = on;
      await room.localParticipant.setMicrophoneEnabled(on);
      members();
    },
    setCamera: async (on) => {
      await room.localParticipant.setCameraEnabled(on, { facingMode: facing });
      members();
    },
    setFacing: async (next) => {
      facing = next;
      // Restarted, not applyConstraints: the library reopens a camera turned off and on with its own saved constraints.
      const camera = videoTrackOf(room.localParticipant, Track.Source.Camera) as LocalVideoTrack | null;
      await camera?.restartTrack({ facingMode: next });
    },
    videoOf: (identity, name = "camera") => {
      const mine = identity === room.localParticipant.identity;
      const track = videoTrackOf(
        mine ? room.localParticipant : room.remoteParticipants.get(identity),
        name === "screen" ? Track.Source.ScreenShare : Track.Source.Camera,
      );
      return track ? { track } : null;
    },
    // The room subscribes to videos by itself, sized by the views it sees.
    watch: () => () => undefined,
    setVolume: (identity, volume) => room.remoteParticipants.get(identity)?.setVolume(volume),
    setHand: async (up) => {
      await room.localParticipant.setAttributes({ hand: handValue(up, Date.now()) });
      members();
    },
    setAgentCamera: async (agentId, on) => {
      await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ agentId, on })), {
        reliable: true,
        topic: CAMERA_TOPIC,
      });
    },
    disconnect: async (coming = false) => {
      signalBack();
      await room.disconnect();
      if (!coming) await stopCallAudioSession();
    },
  };
}
