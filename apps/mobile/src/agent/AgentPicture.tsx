import { agentPictureAt } from "@agenteschat/tokens/look";
import { avatarSkyTones } from "@agenteschat/ui/sky/avatar";
import { Image } from "expo-image";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { appHeaders, useSessionCookie } from "@/lib/auth";
import { photoSource } from "@/lib/photo";
import { serverUrl } from "@/lib/server";
import { useTheme } from "@/ui/theme";
import type { AgentLookInput } from "./looks";

/**
 * An agent given a picture (ADR 0313): the picture in its tile's shape at every size, framed or not (the web's
 * `ac-avatar--picture`), on its colour's sky tone while it loads. It loads with the session, as a person's photo does,
 * the small file for the small faces. While it can't load, `symbol`: the agent drawn as it is without one.
 */
export function AgentPictureFace({
  agent,
  picture,
  size,
  radius,
  name,
  working,
  symbol,
}: {
  agent: AgentLookInput;
  picture: string;
  size: number;
  radius: number | undefined;
  name: string | undefined;
  working: boolean;
  symbol: ReactNode;
}) {
  const { t } = useTranslation();
  const { scheme, colors: c } = useTheme();
  const cookie = useSessionCookie();
  const file = agentPictureAt(picture, size);
  // Stable per file and session, so it isn't fetched again on every render; asked for without the session's cookie it
  // would be refused, so it waits for it.
  const source = useMemo(() => {
    const s = photoSource(file, serverUrl(), appHeaders(cookie ?? ""));
    return s?.headers && cookie === undefined ? null : s;
  }, [file, cookie]);
  const [failed, setFailed] = useState<string | null>(null);
  // A new picture gets a new chance.
  useEffect(() => {
    setFailed((was) => (was === file ? was : null));
  }, [file]);
  if (!source || failed === file) return <>{symbol}</>;
  const [tone] = avatarSkyTones(agent.color, scheme === "dark");
  const corner = radius ?? size * 0.3;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={
        name ? t(working ? "mobile.a11y.agentWorking" : "mobile.a11y.agent", { name }) : t("mobile.a11y.agentPlain")
      }
      style={{
        width: size,
        height: size,
        borderRadius: corner,
        overflow: "hidden",
        backgroundColor: tone,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.line,
      }}
    >
      <Image
        source={source}
        cachePolicy="memory-disk"
        recyclingKey={source.uri}
        transition={0}
        contentFit="cover"
        onError={() => setFailed(file)}
        style={StyleSheet.absoluteFill}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}
