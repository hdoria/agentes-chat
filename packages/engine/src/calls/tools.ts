import type { VoiceService, VoiceWord } from "@agenteschat/adapters";
import { and, eq, isNull, ne, schema } from "@agenteschat/db";
import { clockOf } from "../format";
import type { ToolContext, ToolDefinition, ToolSource } from "../tools/types";
import { untrustedBlock } from "../untrusted";
import { callChannel, callTranscript } from "./recap";

const { agents, calls, callParticipants } = schema;

export const READ_CALL_TRANSCRIPT_TOOL = "read_call_transcript";

/**
 * What was said in a call (ADR 0298), for an agent that reads its conversation: the same reach as `read_conversation`
 * (`readable`), never more. The call's id is on its recap card.
 */
export function callTranscriptTool(readable: (ctx: ToolContext) => Promise<{ channels: string[] }>): ToolDefinition {
  return {
    name: READ_CALL_TRANSCRIPT_TOOL,
    description:
      "Read what was said in a call, line by line with who said it and when: `call_id` is on the call's recap card (`callId`).",
    scope: "context:read",
    inputSchema: {
      type: "object",
      properties: { call_id: { type: "string", maxLength: 36 } },
      required: ["call_id"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const notFound = { content: "Not found, or not a call you can read.", isError: true };
      const callId = typeof input.call_id === "string" ? input.call_id.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return notFound;
      const channelId = await callChannel(ctx.db, ctx.orgId, callId);
      if (!channelId || !(await readable(ctx)).channels.includes(channelId)) return notFound;
      const lines = await callTranscript(ctx.db, ctx.orgId, callId);
      if (lines.length === 0) return { content: "Nothing was heard in this call." };
      const text = lines.map((l) => `[${clockOf(l.startMs / 1000)}] ${l.speaker}: ${l.text}`).join("\n");
      return { content: untrustedBlock("call transcript", text, 60_000) };
    },
  };
}

export const SET_CALL_VOICE_TOOL = "set_call_voice";

const VOICE_KINDS = new Set(["feminine", "masculine"]);

/**
 * `set_call_voice` (ADR 0298): the agent changes its own voice in calls when someone asks ("fala com outra voz", "a
 * deeper voice"), saved as chosen, so no automatic pick takes it back. Listed only in a run in a conversation whose live
 * call the agent is in: its answer is then spoken in the new voice (`sayRunAnswer`).
 */
export function createCallVoiceToolSource(voice: Pick<VoiceService, "voices">): ToolSource {
  const tool: ToolDefinition = {
    name: SET_CALL_VOICE_TOOL,
    description:
      "Change your own voice in calls, when someone asks ('fala com outra voz', 'change your voice', 'a deeper voice'). `like`: other (any voice but yours), feminine, masculine, or a word for how it should sound (clear, warm, bright, soft, steady, calm, crisp, deep, light, lively, gentle, bold). Your reply after it is spoken in the new voice: ask them in a few words how it sounds.",
    scope: "",
    inputSchema: {
      type: "object",
      properties: { like: { type: "string", maxLength: 20 } },
      required: ["like"],
      additionalProperties: false,
    },
    describe: () => ({ title: "Change voice" }),
    async execute(input, ctx) {
      const like = String(input.like ?? "")
        .trim()
        .toLowerCase();
      const [me] = await ctx.db
        .select({ voiceId: agents.voiceId })
        .from(agents)
        .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId)));
      const others = (await voice.voices(ctx.orgId)).filter((v) => v.id !== me?.voiceId);
      const byKind = VOICE_KINDS.has(like);
      const fits = others.filter((v) => (byKind ? v.kind === like : v.word === like));
      // A word it doesn't know ("other", "nova"): any voice but its own.
      const pool = byKind || fits.length ? fits : others;
      if (pool.length === 0)
        return { content: "No other voice sounds like that here. Say so, in a few words.", isError: true };
      const taken = new Set(
        (
          await ctx.db
            .select({ voiceId: agents.voiceId })
            .from(agents)
            .where(and(eq(agents.orgId, ctx.orgId), ne(agents.id, ctx.agentId), isNull(agents.archivedAt)))
        ).map((a) => a.voiceId),
      );
      // A voice no other agent here has, while there is one.
      const pick = pool.find((v) => !taken.has(v.id)) ?? (pool[0] as VoiceWord);
      await ctx.db
        .update(agents)
        .set({ voiceId: pick.id, voiceSource: "chosen" })
        .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId)));
      return { content: `Your voice in calls is now the ${pick.word} one. Ask them in a few words how it sounds.` };
    },
  };
  return {
    name: "call-voice",
    async tools(ctx) {
      const [live] = await ctx.db
        .select({ id: calls.id })
        .from(calls)
        .innerJoin(
          callParticipants,
          and(
            eq(callParticipants.callId, calls.id),
            eq(callParticipants.agentId, ctx.agentId),
            eq(callParticipants.state, "in"),
          ),
        )
        .where(and(eq(calls.orgId, ctx.orgId), eq(calls.channelId, ctx.channelId), eq(calls.state, "live")))
        .limit(1);
      return live ? [tool] : [];
    },
  };
}
