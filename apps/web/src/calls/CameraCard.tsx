import { type Agent, useUpdateAgent } from "@agenteschat/client";
import { cameraSceneName } from "@agenteschat/client/lib/camera";
import {
  AgentCamera,
  CAMERA_KINDS,
  CAMERA_SCENES,
  Card,
  CardHeader,
  GroupHeading,
  RadioGroup,
  RadioPicture,
  SettingRow,
  Switch,
} from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { lookOf } from "@/lib/look";
import { useCalls } from "./CallProvider";

/**
 * Settings › Camera: whether it shares an office with teammates, and the room the agent's camera shows in calls, from
 * previews of all of them grouped by kind (the first homes, the home setups by group, then the rest); the one in use
 * (its default until someone picks) is marked and moves. Saves at once. Shown only where calls are on.
 */
export function CameraCard({ agent, editable }: { agent: Agent; editable: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const calls = useCalls();
  const update = useUpdateAgent(org.id, agent.id);
  if (!calls?.available) return null;
  const look = lookOf(agent);
  const current = agent.cameraScene ?? "";
  const busy = !editable || update.isPending;
  return (
    <Card className="agp-card agp-sec" aria-labelledby="agp-h-camera">
      <CardHeader
        id="agp-h-camera"
        icon="camera"
        title={t("agentPage.camera.title")}
        subtitle={t("agentPage.camera.sub", { name: agent.name })}
      />
      <SettingRow
        title={t("agentPage.camera.shareOffice")}
        hint={t("agentPage.camera.shareOfficeSub", { name: agent.name })}
      >
        <Switch
          checked={
            update.isPending
              ? (update.variables?.shareOffice ?? agent.shareOffice !== false)
              : agent.shareOffice !== false
          }
          disabled={busy}
          onCheckedChange={(shareOffice) => update.mutate({ shareOffice })}
        />
      </SettingRow>
      <RadioGroup
        className="camera-rooms"
        aria-labelledby="agp-h-camera"
        value={current}
        onValueChange={(cameraScene) => update.mutate({ cameraScene })}
      >
        {CAMERA_KINDS.map((kind) => (
          <section key={kind} aria-labelledby={`camera-kind-${kind}`}>
            <GroupHeading level={4} id={`camera-kind-${kind}`} title={t(`agentPage.camera.kinds.${kind}`)} />
            <div className="camera-rooms__grid">
              {CAMERA_SCENES.filter((s) => s.kind === kind).map((s) => {
                const name = cameraSceneName(t, s.id);
                return (
                  <RadioPicture
                    key={s.id}
                    value={s.id}
                    disabled={busy}
                    title={name}
                    picture={
                      <AgentCamera
                        scene={s.id}
                        color={look?.color ?? "sky"}
                        eyes={look?.eyes}
                        still={s.id !== current}
                        res={0.75}
                        label={t("call.cameraOf", { name: agent.name, scene: name })}
                      />
                    }
                  />
                );
              })}
            </div>
          </section>
        ))}
      </RadioGroup>
    </Card>
  );
}
