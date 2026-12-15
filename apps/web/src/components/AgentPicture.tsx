import { type Agent, useAgentPicture, useAgentPictureModel, useUpdateAgent } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { BLANK_LOOK } from "@agenteschat/client/lib/new-agent";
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
import { LookRows } from "@/components/AgentFields";
import { useOrg } from "@/components/org-context";
import { MAX_PHOTO_BYTES } from "@/components/ProfilePhoto";
import { type PictureImage, pickImageFile, squarePicture } from "@/lib/agent-picture";
import { fullLook, lookOf } from "@/lib/look";
import "./agent-picture.css";

export type PictureTab = "look" | "generate" | "upload";

/**
 * Changing an agent's picture (ADR 0313): a popover under its face with three ways in, its look (the symbol's color,
 * eyes and what it wears, and Reset), a picture made from a description, and an image of one's own. Each saves at once;
 * a picture made or chosen shows first and is kept with "Use this picture". `trigger` is the face, a button.
 */
export function AgentPicturePopover({
  agent,
  trigger,
  initialTab = "look",
  defaultOpen = false,
  onLookSaved,
}: {
  agent: Agent;
  trigger: ReactNode;
  initialTab?: PictureTab;
  /** Open from the start (its catalog stories). */
  defaultOpen?: boolean;
  /** A look was saved here: the page drops a look it was editing, so the saved one shows. */
  onLookSaved?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<PictureTab>(initialTab);
  return (
    <Popover
      label={t("agentPicture.title", { name: agent.name })}
      side="bottom"
      align="center"
      open={open}
      onOpenChange={setOpen}
      className="agpic"
      trigger={trigger}
    >
      <Tabs
        variant="segmented"
        value={tab}
        onValueChange={setTab}
        label={t("agentPicture.ways")}
        items={[
          { value: "look", label: t("agentPicture.look") },
          { value: "generate", label: t("agentPicture.generate") },
          { value: "upload", label: t("agentPicture.upload") },
        ]}
      >
        <TabPanel value="look">
          <LookTab agent={agent} onSaved={onLookSaved} />
        </TabPanel>
        <TabPanel value="generate">
          <GenerateTab agent={agent} onUsed={() => setOpen(false)} />
        </TabPanel>
        <TabPanel value="upload">
          <UploadTab agent={agent} onUsed={() => setOpen(false)} />
        </TabPanel>
      </Tabs>
    </Popover>
  );
}

/** The symbol's look, saved at each pick: a pick, or Reset, drops a picture, as choosing the symbol means seeing it. */
function LookTab({ agent, onSaved }: { agent: Agent; onSaved: (() => void) | undefined }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const update = useUpdateAgent(org.id, agent.id);
  const picture = useAgentPicture(org.id, agent.id);
  const hasPicture = Boolean(agentPictureOf(agent.appearance));
  const save = (appearance: NonNullable<Agent["appearance"]>) =>
    update.mutate({ appearance }, { onSuccess: () => onSaved?.() });
  const failure = update.error ?? picture.remove.error;
  return (
    <div className="agpic__pane">
      {hasPicture && (
        <Notice
          icon="image"
          action={
            <Button size="sm" loading={picture.remove.isPending} onClick={() => picture.remove.mutate()}>
              {t("agentPicture.useSymbol")}
            </Button>
          }
        >
          {t("agentPicture.showingPicture")}
        </Notice>
      )}
      <LookRows look={fullLook(lookOf(agent))} onChange={save} />
      {failure && (
        <p className="agpic__error" role="alert">
          {errorText(t, failure)}
        </p>
      )}
      <div className="agpic__foot">
        <Button size="sm" variant="ghost" icon="undo" onClick={() => save({ ...BLANK_LOOK })}>
          {t("agentPicture.reset")}
        </Button>
      </div>
    </div>
  );
}

/** A picture made from a description by the workspace's image AI, shown before it is kept. */
function GenerateTab({ agent, onUsed }: { agent: Agent; onUsed: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const model = useAgentPictureModel(org.id, agent.id);
  const picture = useAgentPicture(org.id, agent.id);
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
            <Button size="sm" variant="primary" loading={picture.set.isPending} onClick={() => void use()}>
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
function UploadTab({ agent, onUsed }: { agent: Agent; onUsed: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const picture = useAgentPicture(org.id, agent.id);
  const [chosen, setChosen] = useState<PictureImage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const choose = async (file: File | undefined) => {
    if (!file) return;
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
    if (!file) return;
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
            loading={picture.set.isPending}
            onClick={() => picture.set.mutate(chosen, { onSuccess: onUsed })}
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
