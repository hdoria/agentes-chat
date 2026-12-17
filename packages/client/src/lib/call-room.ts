import type { CallView } from "../calls/types";
import { callIdentity } from "./call-card";

/**
 * What the call's room says about each participant beyond its tracks (ADR 0297), read the same way on the web and the
 * phone: a raised hand, an agent stopped from speaking, an agent's slow state. Each is a participant attribute, set by
 * the person's own app (`hand`) or by the voice service for an agent (`hand`, `quiet`, `state`).
 */

/** An agent's slow state, from its `state` attribute. `working`: a longer job it took on from the call is running. */
export type CallAgentActivity = "listening" | "addressed" | "thinking" | "working" | "speaking";

const ACTIVITIES = new Set<string>(["listening", "addressed", "thinking", "working", "speaking"]);

/** An agent's `state` attribute as its activity; anything unknown is listening. */
export const activityOf = (state: string | undefined): CallAgentActivity =>
  state && ACTIVITIES.has(state) ? (state as CallAgentActivity) : "listening";

/** At work on what it was asked: the face wears its aura. */
export const isAtWork = (activity: CallAgentActivity | null | undefined) =>
  activity === "thinking" || activity === "working";

/** A raised hand's `hand` attribute: when it went up (ms since the epoch), or null while it is down. */
export function handOf(value: string | undefined): number | null {
  if (!value) return null;
  const at = Number(value);
  return Number.isFinite(at) && at > 0 ? at : null;
}

/** The `hand` attribute that raises a hand now, or lowers it. */
export const handValue = (up: boolean, now: number) => (up ? String(Math.round(now)) : "");

/** An agent someone stopped from speaking: it still listens and answers in the chat. */
export const quietOf = (value: string | undefined) => value === "1";

/**
 * What a participant's tile shows beyond its tracks, the same whichever media carries the call: a room's participant
 * attributes (`marksOfAttributes`), or an `sfu` call's media list (`CallMediaList.marks`, read with `marksOf`). The
 * rest are agents' alone (a person's camera and screen are their tracks).
 */
export interface CallMarks {
  /** A raised hand: when it went up (ms since the epoch), null while down. */
  hand: number | null;
  /** Someone stopped it from speaking: it still listens and answers in the chat. */
  quiet: boolean;
  /** Its computer's screen shows in the call (the apps show its live view). */
  screen: boolean;
  /** Its camera (its room, drawn by each device): on unless someone turned it off. */
  camera: boolean;
  /** The room its camera moved to in this call, when it did. */
  scene: string | null;
}

export const NO_MARKS: CallMarks = { hand: null, quiet: false, screen: false, camera: true, scene: null };

const SCENE = /^[a-z0-9_-]{1,64}$/;

/** A room participant's attributes as its marks. */
export const marksOfAttributes = (a: Readonly<Record<string, string | undefined>>): CallMarks => ({
  hand: handOf(a.hand),
  quiet: quietOf(a.quiet),
  screen: a.screen === "on",
  camera: a.camera !== "off",
  scene: a.scene && SCENE.test(a.scene) ? a.scene : null,
});

/** Someone's marks in an `sfu` call's media list (untrusted data): anything missing or malformed is its default. */
export function marksOf(raw: unknown): CallMarks {
  if (!raw || typeof raw !== "object") return NO_MARKS;
  const m = raw as Record<string, unknown>;
  return {
    hand: typeof m.hand === "number" && Number.isFinite(m.hand) && m.hand > 0 ? m.hand : null,
    quiet: m.quiet === true,
    screen: m.screen === true,
    camera: m.camera !== false,
    scene: typeof m.scene === "string" && SCENE.test(m.scene) ? m.scene : null,
  };
}

/** A raised hand comes down once its person has spoken this long (a cough or a "hm" never lowers it). */
export const HAND_SPEECH_MS = 1500;

/**
 * Who a small call window shows, most relevant first: whoever speaks now (me too, so a window one face wide shows me
 * while I talk), then who spoke last, then agents before people, me last while I'm quiet.
 */
export function speakerOrder<T extends { identity: string; kind: "person" | "agent"; speaking: boolean }>(
  members: readonly T[],
  spokeAt: Readonly<Record<string, number>>,
  me: string,
): T[] {
  const score = (m: T) => (m.speaking ? Number.MAX_SAFE_INTEGER : (spokeAt[m.identity] ?? 0));
  const quietMe = (m: T) => m.identity === me && !m.speaking;
  const others = members
    .filter((m) => !quietMe(m))
    .map((m, i) => ({ m, i }))
    .sort((a, b) => score(b.m) - score(a.m) || Number(b.m.kind === "agent") - Number(a.m.kind === "agent") || a.i - b.i)
    .map((x) => x.m);
  return [...others, ...members.filter(quietMe)];
}

/** When each identity last spoke: `prev` with whoever speaks now stamped `now`. Unchanged, the same object. */
export function stampSpeakers(
  prev: Readonly<Record<string, number>>,
  members: readonly { identity: string; speaking: boolean }[],
  now: number,
): Record<string, number> {
  const speaking = members.filter((m) => m.speaking);
  if (speaking.length === 0) return prev as Record<string, number>;
  const next = { ...prev };
  for (const m of speaking) next[m.identity] = now;
  return next;
}

/**
 * My own words on their way to the captions: I spoke, and no caption of mine has come since. `speaking` while I talk;
 * the line waits `MY_CAPTION_WAIT_MS` after I stop, then gives up (noise the hearing never writes).
 */
export interface MySpeech {
  speaking: boolean;
  /** When I last started speaking. */
  since: number | null;
  endedAt: number | null;
  /** When my newest caption came. */
  captionAt: number | null;
}

export const MY_SPEECH_IDLE: MySpeech = { speaking: false, since: null, endedAt: null, captionAt: null };
export const MY_CAPTION_WAIT_MS = 6000;

/** My speech after the room said whether I speak now. Unchanged, the same object. */
export function mySpeechAfter(prev: MySpeech, speaking: boolean, now: number): MySpeech {
  if (speaking === prev.speaking) return prev;
  return speaking ? { ...prev, speaking, since: now, endedAt: null } : { ...prev, speaking, endedAt: now };
}

/** A caption of mine came: the waiting line gives way to it. */
export const mySpeechCaptioned = (prev: MySpeech, now: number): MySpeech => ({ ...prev, captionAt: now });

/** Whether my waiting line shows now. */
export function myCaptionPending(s: MySpeech, now: number): boolean {
  if (s.since === null || (s.captionAt !== null && s.captionAt >= s.since)) return false;
  return s.speaking || (s.endedAt !== null && now - s.endedAt < MY_CAPTION_WAIT_MS);
}

/**
 * Whether my raised hand comes down: I have been speaking `HAND_SPEECH_MS` since it went up. `speakingSince`: when my
 * current speech began (null while silent).
 */
export const handComesDown = (hand: number | null, speakingSince: number | null, now: number) =>
  hand !== null && speakingSince !== null && speakingSince >= hand && now - speakingSince >= HAND_SPEECH_MS;

/**
 * Whether the media server let me go because someone took me out of the call. It names both the same way: an owner or
 * admin taking me out, and my own newer device taking my seat (core lets the older session go). Core marks a seat
 * taken away as left before letting its session go, so the call itself tells which: still in, it was my other device.
 */
export const takenOut = (call: Pick<CallView, "participants">, me: string) =>
  !call.participants.some((p) => callIdentity(p.kind, p.id) === me && (p.state === "in" || p.state === "joining"));

/** An agent's own presence in the live file on the call's stage: the one editing first, else the one looking. */
export function stageAgentPeer<P extends { user: { kind: string; id: string }; state: { mode?: string } }>(
  peers: readonly P[],
  agentId: string,
): P | null {
  const its = peers.filter((p) => p.user.kind === "agent" && p.user.id === agentId);
  return its.find((p) => p.state.mode === "editing") ?? its[0] ?? null;
}
