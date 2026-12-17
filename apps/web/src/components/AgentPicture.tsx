import { type Agent, useAgentPicture, useAgentPictureModel } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import {
  agentPictureOf,
  Button,
  dragsFiles,
  Locked,
  Notice,
  Popover,
  pastedFiles,
  TabPanel,
  Tabs,
  Textarea,
  transferFiles,
} from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { type ClipboardEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { MAX_PHOTO_BYTES } from "@/components/ProfilePhoto";
import { type PictureImage, pickImageFile, squarePicture } from "@/lib/agent-picture";
import "./agent-picture.css";

type Picture = ReturnType<typeof useAgentPicture>;

/** The face handles photos. The symbol has a single editor and draft in Settings (ADR 0314). */
export function AgentPicturePopover({
  agent,
  trigger,
  onEditLook,
  onPictureSaved,
}: {
  agent: Agent;
  trigger: ReactNode;
  onEditLook?: () => void;
  onPictureSaved: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const picture = useAgentPicture(org.id, agent.id);
  const { remove } = picture;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"upload" | "generate">("upload");
  const toggle = (next: boolean) => {
    if (next) {
      if (!picture.generate.isPending) picture.generate.reset();
      if (!picture.set.isPending) picture.set.reset();
      if (!remove.isPending) remove.reset();
    }
    setOpen(next);
  };
  const used = () => {
    onPictureSaved();
    setOpen(false);
  };
  return (
    <Popover
      label={t("agentPicture.title", { name: agent.name })}
      side="bottom"
      align="center"
      open={open}
      onOpenChange={toggle}
      className="agpic"
      trigger={trigger}
    >
      <Tabs
        variant="segmented"
        value={tab}
        onValueChange={setTab}
        label={t("agentPicture.ways")}
        items={[
          { value: "upload", label: t("agentPicture.upload") },
          { value: "generate", label: t("agentPicture.generate") },
        ]}
      >
        <TabPanel value="upload">
          <UploadTab picture={picture} onUsed={used} />
        </TabPanel>
        <TabPanel value="generate">
          <GenerateTab agent={agent} picture={picture} onUsed={used} />
        </TabPanel>
      </Tabs>
      {agentPictureOf(agent.appearance) && <UseSymbol picture={picture} onRemoved={() => setOpen(false)} />}
      {onEditLook && (
        <Button
          block
          variant="ghost"
          size="sm"
          icon="edit"
          onClick={() => {
            setOpen(false);
            onEditLook();
          }}
        >
          {t("agentPage.settings.identity")}
        </Button>
      )}
    </Popover>
  );
}

function UseSymbol({ picture, onRemoved }: { picture: Picture; onRemoved: () => void }) {
  const { t } = useTranslation();
  const { remove } = picture;
  return (
    <>
      <Button
        block
        size="sm"
        variant="ghost"
        icon="undo"
        disabled={picture.set.isPending}
        loading={remove.isPending}
        onClick={() => remove.mutate(undefined, { onSuccess: onRemoved })}
      >
        {t("agentPicture.useSymbol")}
      </Button>
      {remove.error && (
        <p className="agpic__error" role="alert">
          {errorText(t, remove.error)}
        </p>
      )}
    </>
  );
}

/** A picture made from a description by the workspace's image AI, shown before it is kept. */
function GenerateTab({ agent, picture, onUsed }: { agent: Agent; picture: Picture; onUsed: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const model = useAgentPictureModel(org.id, agent.id);
  const [description, setDescription] = useState("");
  const made = picture.generate.data;
  const failure = picture.generate.error ?? picture.set.error;
  // No key for an image AI: where one is added, for who may add one; the others ask.
  if (model.data === null) {
    const mayAdd = can(org, "manage_credentials");
    return (
      <div className="agpic__pane">
        <Notice
          icon="image"
          {...(mayAdd
            ? {
                action: (
                  <Button
                    size="sm"
                    onClick={() =>
                      void navigate({
                        to: "/org/$orgId/settings/$section",
                        params: { orgId: org.id, section: "usage" },
                        search: { tab: "accounts" },
                      })
                    }
                  >
                    {t("agentPicture.addKey")}
                  </Button>
                ),
              }
            : {})}
        >
          {t(mayAdd ? "agentPicture.noModel" : "agentPicture.noModelAsk")}
        </Notice>
      </div>
    );
  }
  const use = async () => {
    if (!made) return;
    const image = await squarePicture(base64Blob(made.imageBase64, made.contentType));
    if (image) await picture.set.mutateAsync(image).then(onUsed, () => undefined);
  };
  return (
    <div className="agpic__pane">
      <Locked when={picture.generate.isPending || picture.set.isPending}>
        {made ? (
          <div className="agpic__result">
            <img
              className="agpic__preview"
              src={`data:${made.contentType};base64,${made.imageBase64}`}
              alt={t("agentPicture.preview")}
            />
          </div>
        ) : (
          <Textarea
            aria-label={t("agentPicture.describe")}
            placeholder={t("agentPicture.describePlaceholder")}
            value={description}
            maxLength={600}
            rows={4}
            onChange={(e) => setDescription(e.target.value)}
          />
        )}
      </Locked>
      {model.data && (
        <p className="agpic__hint">{t("agentPicture.madeWith", { model: model.data.label, name: agent.name })}</p>
      )}
      {failure && (
        <p className="agpic__error" role="alert">
          {errorText(t, failure)}
        </p>
      )}
      <div className="agpic__foot">
        {made ? (
          <>
            <Button size="sm" variant="ghost" disabled={picture.set.isPending} onClick={() => picture.generate.reset()}>
              {t("agentPicture.again")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={picture.remove.isPending}
              loading={picture.set.isPending}
              onClick={() => void use()}
            >
              {t("agentPicture.use")}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="primary"
            loading={picture.generate.isPending}
            disabled={!description.trim()}
            onClick={() => picture.generate.mutate(description.trim())}
          >
            {t("agentPicture.generateAction")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** An image of one's own: dragged, dropped, pasted or picked, squared here, shown before it is kept. */
function UploadTab({ picture, onUsed }: { picture: Picture; onUsed: () => void }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<PictureImage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const choose = async (file: File | undefined) => {
    if (!file || picture.set.isPending) return;
    if (!file.type.startsWith("image/")) return setProblem(t("photo.notImage"));
    if (file.size > MAX_PHOTO_BYTES) return setProblem(t("photo.tooBig"));
    const image = await squarePicture(file);
    if (!image) return setProblem(t("photo.notImage"));
    setProblem(null);
    picture.set.reset();
    setChosen(image);
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const file = pastedFiles(e.clipboardData)[0];
    if (!file || picture.set.isPending) return;
    e.preventDefault();
    void choose(file);
  };
  const failure = problem ?? (picture.set.error ? errorText(t, picture.set.error) : null);
  return (
    <div className="agpic__pane" onPaste={onPaste}>
      <Locked when={picture.set.isPending}>
        {chosen ? (
          <div className="agpic__result">
            <img
              className="agpic__preview"
              src={`data:${chosen.contentType};base64,${chosen.imageBase64}`}
              alt={t("agentPicture.preview")}
            />
          </div>
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; its Browse files button is the keyboard way
          <div
            className="agpic__drop"
            data-over={over || undefined}
            onDragOver={(e) => {
              if (!dragsFiles(e.dataTransfer)) return;
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void choose(transferFiles(e.dataTransfer)[0]);
            }}
          >
            <p className="agpic__drop-words">{t("agentPicture.drop")}</p>
            <p className="agpic__hint">{t("agentPicture.dropHelp")}</p>
            <Button size="sm" onClick={() => pickImageFile(choose)}>
              {t("agentPicture.browse")}
            </Button>
          </div>
        )}
      </Locked>
      {failure && (
        <p className="agpic__error" role="alert">
          {failure}
        </p>
      )}
      {chosen && (
        <div className="agpic__foot">
          <Button size="sm" variant="ghost" disabled={picture.set.isPending} onClick={() => setChosen(null)}>
            {t("agentPicture.other")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={picture.remove.isPending}
            loading={picture.set.isPending}
            onClick={() => void picture.set.mutateAsync(chosen).then(onUsed, () => undefined)}
          >
            {t("agentPicture.use")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Bytes the server sent in base64, as a picture to square. */
function base64Blob(data: string, type: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}
