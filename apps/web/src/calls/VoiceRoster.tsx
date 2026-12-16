import { useChannelCall } from "@agenteschat/client";
import { callIdentity } from "@agenteschat/client/lib/call-card";
import { type RosterMark, type RosterVoiceMark, rosterMarks } from "@agenteschat/client/lib/call-roster";
import { Icon, type IconName, Tip } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ActorAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useCallState, useCalls } from "./CallProvider";
import { useVoiceBackOn } from "./CallStage";
import { useCallName } from "./CallTile";

const MARK_ICON: Record<RosterMark | RosterVoiceMark, IconName> = {
  hand: "hand",
  screen: "screenShare",
  camera: "camera",
  silenced: "mute",
  micOff: "micOff",
  quiet: "micOff",
  capped: "micOff",
};

/**
 * Under a voice channel in the sidebar, a tree from its speaker icon: who is in its call now, with small marks at each
 * row's end, like Discord's: a shared screen, a camera on, the microphone off (what each device told the server, so
 * people outside the call see them too). While this tab is in the call, the room's own state goes first, adding who
 * speaks (a ring on the face, the branch in full colour) and a raised hand.
 */
export function VoiceRoster({ channelId }: { channelId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const calls = useCalls();
  const call = useChannelCall(org.id, channelId, Boolean(calls?.available));
  const room = useCallState((s) => (s.channelId === channelId ? s.members : null));
  const name = useCallName();
  const back = useVoiceBackOn();
  if (!calls?.available || !call) return null;
  const inCall = call.participants.filter((p) => p.state === "in" || p.state === "joining");
  if (inCall.length === 0) return null;
  const said = (mark: RosterMark | RosterVoiceMark, who: string) =>
    mark === "micOff"
      ? t("call.micOff")
      : mark === "capped"
        ? t("call.capped", { name: who, date: back })
        : t(`call.roster.${mark}`);
  return (
    <ul className="voice-roster" aria-label={t("call.people", { count: inCall.length })}>
      {inCall.map((p) => {
        const live = room?.find((m) => m.identity === callIdentity(p.kind, p.id));
        const who = name(p.kind, p.id);
        const speaking = Boolean(live?.speaking || live?.activity === "speaking");
        const { marks, voice } = rosterMarks(live ?? p);
        const mark = (m: RosterMark | RosterVoiceMark) => (
          <Tip key={m} look="ac-msg__tip" align="end" tip={said(m, who)} className="voice-roster__mark" data-mark={m}>
            <Icon name={MARK_ICON[m]} size={16} label={said(m, who)} />
          </Tip>
        );
        return (
          <li
            key={`${p.kind}:${p.id}`}
            className="voice-roster__row ac-iconline"
            data-joining={p.state === "joining" || undefined}
            data-speaking={speaking || undefined}
          >
            <span className="voice-roster__face">
              <ActorAvatar actor={{ type: p.kind, id: p.id }} name={who} size="xs" speaking={speaking} />
            </span>
            <span className="voice-roster__name">{who}</span>
            {(live || p.micOn != null || voice) && (
              <span className="voice-roster__marks">
                {marks.map(mark)}
                {/* Kept while empty: a microphone going on and off never moves the name. */}
                <span className="voice-roster__voice">{voice && mark(voice)}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
