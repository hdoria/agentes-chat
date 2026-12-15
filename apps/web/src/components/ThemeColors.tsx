import {
  BUILT_IN_THEMES,
  Button,
  type ColorTheme,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  parseTheme,
  Radio,
  RadioGroup,
  SettingRow,
  Textarea,
  themeFile,
  themeScheme,
  themeSwatch,
} from "@agenteschat/ui";
import { type CSSProperties, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import "./theme-colors.css";

const BUILT_IN_IDS = new Set(BUILT_IN_THEMES.map((t) => t.id));

/** The names of the themes the app ships (`BUILT_IN_THEMES`), by id. */
const NAME_KEYS = {
  default: "themes.names.default",
  graphite: "themes.names.graphite",
  ocean: "themes.names.ocean",
  forest: "themes.names.forest",
  ember: "themes.names.ember",
  paper: "themes.names.paper",
  indigo: "themes.names.indigo",
} as const;
const nameKey = (id: string) => (id in NAME_KEYS ? NAME_KEYS[id as keyof typeof NAME_KEYS] : undefined);

/** A theme's name: the app's own in the person's language, one added as its file names it. */
export function useThemeName() {
  const { t } = useTranslation();
  return (theme: ColorTheme): string => {
    const key = nameKey(theme.id);
    return key ? t(key) : theme.name;
  };
}

/**
 * A small window in the theme's colors, in the mode it would show now (its own when it draws one only): its sidebar,
 * its page with a card, words and an agent.
 */
function ThemePicture({ theme, className }: { theme: ColorTheme; className?: string }) {
  const { chosen } = useTheme();
  const swatch = themeSwatch(theme, themeScheme(theme, chosen));
  const style = {
    "--tp-side": swatch.side,
    "--tp-bg": swatch.bg,
    "--tp-raised": swatch.raised,
    "--tp-ink": swatch.ink,
    "--tp-muted": swatch.muted,
    "--tp-agent": swatch.agent,
  } as CSSProperties;
  return (
    <span className={["theme-pic", className].filter(Boolean).join(" ")} style={style} aria-hidden="true">
      <span className="theme-pic__side">
        <span className="theme-pic__dot" />
        <span className="theme-pic__bar" />
        <span className="theme-pic__bar theme-pic__bar--short" />
      </span>
      <span className="theme-pic__page">
        <span className="theme-pic__card">
          <span className="theme-pic__words" />
          <span className="theme-pic__words theme-pic__words--muted" />
        </span>
        <span className="theme-pic__agent" />
      </span>
    </span>
  );
}

/** Configurações › Aparência › Cores: the theme laid over the design system, on this browser. */
export function ThemeColorsRow() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const name = useThemeName();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingRow
        id="look-colors"
        lead={<ThemePicture theme={colors} className="theme-pic--lead" />}
        title={t("themes.title")}
        status={name(colors)}
        onOpen={() => setOpen(true)}
      />
      <ThemeColorsDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * The themes, each a picture of a window in its colors; a pick applies at once, like light and dark. A theme of one's
 * own comes in as a file (`parseTheme`): the current one copies out as the file to start from, every mistake in a
 * pasted one is listed at once, and nothing changes until it reads.
 */
function ThemeColorsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { colors, themes, pickColors, addColors, removeColors } = useTheme();
  const name = useThemeName();
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  const close = () => {
    setAdding(false);
    setFile("");
    setErrors([]);
    onClose();
  };
  const copy = () => {
    const start = BUILT_IN_IDS.has(colors.id)
      ? { ...colors, id: `${colors.id}-mine`, name: `${name(colors)} (${t("themes.mine")})` }
      : colors;
    void navigator.clipboard.writeText(themeFile(start)).then(
      () => toast.show(t("themes.copied")),
      () => toast.show(t("themes.copyFailed")),
    );
  };
  const add = () => {
    let json: unknown;
    try {
      json = JSON.parse(file);
    } catch {
      setErrors([t("themes.notJson")]);
      return;
    }
    const parsed = parseTheme(json);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    addColors(parsed.theme);
    setAdding(false);
    setFile("");
    setErrors([]);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={t("themes.title")}
      description={t("themes.description")}
      closeLabel={t("common.close")}
      size="md"
    >
      <DialogBody>
        {adding ? (
          <Field
            label={t("themes.fileLabel")}
            error={errors.length ? <span className="theme-errors">{errors.join("\n")}</span> : undefined}
          >
            <Textarea
              value={file}
              onChange={(e) => {
                setFile(e.target.value);
                setErrors([]);
              }}
              rows={12}
              spellCheck={false}
              className="theme-file"
              placeholder={t("themes.filePlaceholder")}
            />
          </Field>
        ) : (
          <RadioGroup
            value={colors.id}
            onValueChange={pickColors}
            aria-label={t("themes.title")}
            className="theme-grid"
          >
            {themes.map((theme) => (
              <label key={theme.id} htmlFor={`theme-${theme.id}`} className="theme-grid__item">
                <ThemePicture theme={theme} />
                <span className="theme-grid__name">
                  <Radio value={theme.id} id={`theme-${theme.id}`} />
                  {name(theme)}
                </span>
              </label>
            ))}
          </RadioGroup>
        )}
      </DialogBody>
      <DialogFooter>
        {adding ? (
          <>
            <Button variant="ghost" onClick={() => setAdding(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={add} disabled={!file.trim()}>
              {t("themes.add")}
            </Button>
          </>
        ) : (
          <>
            {!BUILT_IN_IDS.has(colors.id) && (
              <Button variant="ghost" onClick={() => removeColors(colors.id)}>
                {t("themes.remove")}
              </Button>
            )}
            <Button variant="ghost" onClick={copy}>
              {t("themes.copy")}
            </Button>
            <Button onClick={() => setAdding(true)}>{t("themes.addOwn")}</Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}
