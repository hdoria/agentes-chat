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
import { routeToSpeaker, startCallAudioSession, stopCallAudioSession } from "./audio-route";
import { identityOf, type RoomMember, roomMemberOf } from "./logic";

/**
 * The call's room on the media server (ADR 0297), through its audio and video library. Loaded only when a call starts
 * (`session.ts` requires it then), so a phone that never calls never sets the library up. Everything the screens need
 * leaves here as plain values (`RoomMember`) and video tracks.
 */

registerGlobals();

export interface RoomHandlers {
  onMembers: (members: RoomMember[]) => void;
  onLocalSpeech: () => void;
  onData: (topic: string, from: string, text: string) => void;
  /**
   * Past the library's own retries the room is `lost` (worth a rejoin) or `gone` (deleted or closed: the call may have
   * ended). `removed`: the media server let this device go (taken out, or for this person's newer device); `moved`: the
   * newer device took the seat. `ended`: the call is over for this device.
   */
  onStatus: (status: "connected" | "reconnecting" | "lost" | "gone" | "ended" | "removed" | "moved") => void;
  /** My microphone went off: I turned it off, or an owner or admin did for everyone. */
  onMicOff: () => void;
  /** My connection has been poor for a while (or is fine again); my camera sends nothing though it is on. */
  onLink: (link: { poor: boolean; cameraStuck: boolean }) => void;
}

/** A camera to draw: a track for the room's own view, or a stream's address for a plain video view. */
export type VideoSource = { track: VideoTrack } | { streamURL: string };

/** Which of the phone's cameras: the front (selfie) one or the back one. */
export type CameraFacing = "user" | "environment";

export interface RoomControl {
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  /** The camera it uses: switched at once while it is on, and the one it turns on with next. */
  setFacing(facing: CameraFacing): Promise<void>;
  setSpeaker(on: boolean): Promise<void>;
  /** A person's camera, or this phone's own. */
  videoOf(identity: string): VideoSource | null;
  /** A tile shows this person's camera at `width`; the returned function says it no longer does. */
  watch(identity: string, width: number): () => void;
  /** How loud someone plays on this phone only (0: "Mute for me"). */
  setVolume(identity: string, volume: number): void;
  /** Raises or lowers my hand for everyone in the call. */
  setHand(up: boolean): Promise<void>;
  /** Turns an agent's camera on or off for everyone in the call (the voice service turns it). */
  setAgentCamera(agentId: string, on: boolean): Promise<void>;
  disconnect(): Promise<void>;
}

const decoder = new TextDecoder();

/** `mic`: whether this person allowed the microphone. Refused, the call is listen-only and never asks for it. */
export async function connectRoom(url: string, token: string, mic: boolean, h: RoomHandlers): Promise<RoomControl> {
  await startCallAudioSession();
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
  room.on(RoomEvent.TrackMuted, (pub: { source?: Track.Source }, p: Participant) => {
    if (p === room.localParticipant && pub.source === Track.Source.Microphone) h.onMicOff();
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
    void stopCallAudioSession();
    // Taken out or let go for this person's newer device: the session reads the call to tell which. A media server left
    // to itself swaps two sessions under one identity, which is always the other device.
    if (reason === DisconnectReason.PARTICIPANT_REMOVED) h.onStatus("removed");
    else if (reason === DisconnectReason.DUPLICATE_IDENTITY) h.onStatus("moved");
    else
      h.onStatus(reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED ? "gone" : "lost");
  });
  try {
    await room.connect(url, token);
    if (mic) await room.localParticipant.setMicrophoneEnabled(true);
  } catch (error) {
    // A join that failed halfway leaves no room behind: the session never got a handle to disconnect it.
    room.removeAllListeners();
    await room.disconnect().catch(() => undefined);
    await stopCallAudioSession();
    throw error;
  }
  h.onStatus("connected");
  members();
  let facing: CameraFacing = "user";
  const cameraOf = (p: LocalParticipant | RemoteParticipant | undefined) =>
    (p?.getTrackPublication(Track.Source.Camera)?.videoTrack as VideoTrack | undefined) ?? null;
  return {
    setMic: async (on) => {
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
      await (cameraOf(room.localParticipant) as LocalVideoTrack | null)?.restartTrack({ facingMode: next });
    },
    setSpeaker: routeToSpeaker,
    videoOf: (identity) => {
      const track =
        identity === room.localParticipant.identity
          ? cameraOf(room.localParticipant)
          : cameraOf(room.remoteParticipants.get(identity));
      return track ? { track } : null;
    },
    // The room subscribes to cameras by itself, sized by the views it sees.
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
    disconnect: async () => {
      signalBack();
      await room.disconnect();
      await stopCallAudioSession();
    },
  };
}
