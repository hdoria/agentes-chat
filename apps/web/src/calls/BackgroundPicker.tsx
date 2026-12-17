import { CALL_BACKGROUNDS, type CallBackground } from "@agenteschat/client/lib/call-backgrounds";
import { Button, PictureTile, Popover } from "@agenteschat/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { paintCallArtOn } from "@/lib/call-art-paint";
import { useToast } from "@/lib/toast";
import { useCallState, useCalls } from "./CallProvider";
import { savedBackground } from "./media";

/** The meadow under the blur tiles: what a blurred room looks like, in the product's own picture. */
const BLUR_SAMPLE = CALL_BACKGROUNDS.find((b) => b.id === "meadow") as Extract<CallBackground, { kind: "art" }>;

/** A picture's tile: the camera's picture in its sky pixels, scaled by the box in whole squares. */
function ArtThumb({ background }: { background: Extract<CallBackground, { kind: "art" }> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) paintCallArtOn(ref.current, background.id);
  }, [background]);
  return <canvas ref={ref} className="call-bg__art" />;
}

/**
 * The camera's background beside the camera button: none, the room blurred a little or a lot, or one of the product's
 * pictures. A pick applies at once (and when the camera turns on later), is kept on this device for the next calls,
 * and holds every tile while it starts; a browser that can't cut a person out says so and keeps the camera plain.
 */
export function BackgroundPicker({ size = "md" }: { size?: "md" | "sm" }) {
  const { t } = useTranslation();
  const calls = useCalls();
  const toast = useToast();
  const cameraOn = useCallState((s) => s.cameraOn);
  const [chosen, setChosen] = useState<CallBackground>(savedBackground);
  const [pending, setPending] = useState<string | null>(null);
  if (!calls) return null;
  const pick = (background: CallBackground) => {
    if (pending || background.id === chosen.id) return;
    setPending(background.id);
    calls
      .setBackground(background)
      .then(() => setChosen(background))
      .catch(() => toast.show(t("call.background.failed"), "error"))
      .finally(() => setPending(null));
  };
  return (
    <Popover
      label={t("call.background.title")}
      className="call-bg"
      onOpenChange={(open) => {
        if (open) void import("./backgrounds").then((b) => b.warmBackgrounds()).catch(() => {});
      }}
      trigger={
        <Button
          size={size}
          iconOnly
          icon="sparkle"
          aria-pressed={chosen.kind !== "off"}
          aria-label={t("call.background.button")}
          title={t("call.background.button")}
        />
      }
    >
      <p className="call-bg__title">{t("call.background.title")}</p>
      {!cameraOn && <p className="call-bg__hint">{t("call.background.cameraOff")}</p>}
      <div className="call-bg__grid">
        {CALL_BACKGROUNDS.map((b) => {
          const name = t(`call.background.choice.${b.id}`);
          return (
            <PictureTile
              key={b.id}
              label={name}
              className={b.kind === "blur" ? `call-bg__tile--${b.id}` : undefined}
              pressed={chosen.id === b.id}
              busy={pending === b.id}
              disabled={pending !== null}
              onClick={() => pick(b)}
            >
              {b.kind === "off" ? (
                // Its word, not a glyph: a tile of the camera's shape is no icon button.
                <span className="call-bg__none">{name}</span>
              ) : (
                <ArtThumb background={b.kind === "art" ? b : BLUR_SAMPLE} />
              )}
            </PictureTile>
          );
        })}
      </div>
    </Popover>
  );
}
