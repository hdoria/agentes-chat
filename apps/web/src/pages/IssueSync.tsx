import type { Issue, IssueProjectRef, IssueSync } from "@agenteschat/client";
import { useChannels, useConnections, useIssueSyncAction, useIssueSyncs } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { relativeTime } from "@agenteschat/client/lib/format";
import { webUrl } from "@agenteschat/client/lib/guards";
import {
  AZURE_DEVOPS,
  AZURE_DEVOPS_MARK,
  AZURE_DEVOPS_NAME,
  externalChip,
  outsideAssignee,
  SYNC_LIMITS,
  type SyncDraft,
  syncConnections,
  syncDraft,
  syncDraftProblem,
  syncInputOf,
  syncOfProject,
  syncPatchOf,
  syncStanding,
  toggleType,
  typeChoices,
  workItemNumber,
} from "@agenteschat/client/lib/issue-sync";
import { can } from "@agenteschat/client/lib/permissions";
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Input,
  Locked,
  Segmented,
  Select,
  SettingRow,
  SettingRows,
  Switch,
} from "@agenteschat/ui";
import { type MouseEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppStoreLink } from "@/components/app-store-context";
import { ConnectorIcon } from "@/components/ConnectorIcon";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { Trans } from "@/i18n/Trans";
import { useToast } from "@/lib/toast";

/*
 * A board project mirroring Azure DevOps work items (ADR 0315): its setup for who manages apps, how it stands among the
 * board's counts, a mirrored card's chip and a mirrored task's origin.
 */

/** Azure DevOps' mark at a line of words' icon size. */
export function AzureDevOpsMark({ size = "line" }: { size?: "line" | "md" }) {
  return <ConnectorIcon def={AZURE_DEVOPS_MARK} label={AZURE_DEVOPS_NAME} size={size} />;
}

/** Opens an outside address in a new tab from inside a card, which is itself a link: the card stays closed. */
function openOutside(e: MouseEvent, url: string) {
  e.preventDefault();
  e.stopPropagation();
  window.open(url, "_blank", "noopener,noreferrer");
}

/** A mirrored card's `AzDO 397903 · Active`: opens the work item in a new tab, never the card. */
export function ExternalChipText({ issue }: { issue: Pick<Issue, "external"> }) {
  const { t } = useTranslation();
  const chip = externalChip(issue);
  if (!chip) return null;
  const url = chip.url ? webUrl(chip.url) : null;
  if (!url) return <>{chip.text}</>;
  return (
    <Button
      variant="bare"
      className="issue-card__outside"
      aria-label={t("issues.sync.open", { number: issue.external ? workItemNumber(issue.external) : "" })}
      onClick={(e) => openOutside(e, url)}
      // A press here is no pick-up of the card it is on.
      onPointerDown={(e) => e.stopPropagation()}
    >
      {chip.text}
    </Button>
  );
}

/**
 * A mirrored task's origin, under who made it: the work item it mirrors (a link out), its state there, when its sync
 * last ran and who has it there when no member does; then what comes from Azure DevOps. A task whose sync was removed
 * says only where it came from: it is an ordinary task now.
 */
export function MirrorLine({ issue }: { issue: Pick<Issue, "external" | "source" | "assignees"> }) {
  const { t, i18n } = useTranslation();
  const ext = issue.external;
  if (!ext) return null;
  const url = ext.url ? webUrl(ext.url) : undefined;
  const synced = Boolean(ext.syncId);
  const assignee = outsideAssignee(issue);
  const facts = [
    ext.state,
    synced && ext.syncedAt
      ? t("issues.sync.status.synced", { when: relativeTime(t, i18n.language, ext.syncedAt) })
      : null,
    assignee ? t("issues.sync.assignedThere", { name: assignee }) : null,
  ].filter(Boolean);
  return (
    <div className="issue-mirror">
      <p className="small muted ac-iconline">
        <AzureDevOpsMark />
        <span>
          <Trans
            i18nKey={synced ? "issues.sync.mirror" : "issues.sync.mirrorEnded"}
            values={{ number: workItemNumber(ext) }}
            components={[url ? <OutsideLink key="l" href={url} /> : <b key="l" />]}
          />
          {facts.map((f) => (
            <span key={f}> · {f}</span>
          ))}
        </span>
      </p>
      {synced && <p className="small muted">{t("issues.sync.mirrorNote")}</p>}
    </div>
  );
}

/** A link out in a sentence (`Trans` fills its words), opening in a new tab. */
function OutsideLink({ href, children }: { href: string; children?: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="ac-link">
      {children}
    </a>
  );
}

/** "Última sincronização: há 3 min", "Desligada…", or why it failed. */
function useStandingText() {
  const { t, i18n } = useTranslation();
  return (sync: IssueSync) => {
    const s = syncStanding(sync);
    if (s.kind === "failed") return t("issues.sync.status.failed", { error: s.error });
    if (s.kind === "off") return t("issues.sync.status.off");
    if (s.kind === "waiting") return t("issues.sync.status.waiting");
    return t("issues.sync.status.synced", { when: relativeTime(t, i18n.language, s.at) });
  };
}

/**
 * A synced project's board says so among its counts, for everyone: in the attention tone when its last run failed.
 * Who manages apps opens its setup from there.
 */
export function SyncCount({ project, onOpen }: { project: IssueProjectRef; onOpen?: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const sync = syncOfProject(useIssueSyncs(org.id).data, project.id);
  const standing = useStandingText();
  if (!sync) return null;
  const s = syncStanding(sync);
  const words = (
    <>
      <AzureDevOpsMark />{" "}
      <span className="issues-synccount__words">
        {t(
          s.kind === "failed"
            ? "issues.sync.board.failed"
            : s.kind === "off"
              ? "issues.sync.board.off"
              : "issues.sync.board.on",
        )}
      </span>
    </>
  );
  return (
    <span className="issues-synccount" data-tone={s.kind === "failed" ? "warn" : undefined}>
      {" · "}
      {onOpen ? (
        <Button variant="bare" className="issues-synccount__open" title={standing(sync)} onClick={onOpen}>
          {words}
        </Button>
      ) : (
        <span title={standing(sync)}>{words}</span>
      )}
    </span>
  );
}

/**
 * "Sincronizar com Azure DevOps": a project's sync made or changed (an account, the Azure DevOps project, an area,
 * the sprints, the types, who sees its tasks); once it exists, how it stands, its switch, Sync now and Remove.
 * Mounted while open, for who manages apps.
 */
export function IssueSyncDialog({ project, onClose }: { project: IssueProjectRef; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const syncs = useIssueSyncs(org.id);
  const connections = useConnections(org.id);
  const ready = syncs.isSuccess && connections.isSuccess;
  const failed = (syncs.isError && !syncs.data) || (connections.isError && !connections.data);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("issues.sync.title", { project: project.name })}
      description={t("issues.sync.description")}
      leading={<AzureDevOpsMark size="md" />}
      closeLabel={t("common.close")}
    >
      {failed ? (
        <DialogBody>
          <ErrorState
            error={syncs.error ?? connections.error}
            onRetry={() => {
              void syncs.refetch();
              void connections.refetch();
            }}
          />
        </DialogBody>
      ) : !ready ? (
        <DialogBody>
          <LoadingList count={4} avatar={false} />
        </DialogBody>
      ) : (
        <SyncForm
          project={project}
          sync={syncOfProject(syncs.data, project.id)}
          accounts={syncConnections(connections.data)}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function SyncForm({
  project,
  sync,
  accounts,
  onClose,
}: {
  project: IssueProjectRef;
  sync: IssueSync | null;
  accounts: ReturnType<typeof syncConnections>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useIssueSyncAction(org.id);
  const channels = useChannels(org.id);
  const [draft, setDraft] = useState<SyncDraft>(() => syncDraft(sync, accounts));
  const [tried, setTried] = useState(false);
  const [removing, setRemoving] = useState(false);
  const set = (patch: Partial<SyncDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const problem = syncDraftProblem(draft);
  // Its own account even when it is gone from the list (removed, a person's own): the select names what it reads with.
  const accountOptions = [
    ...accounts.map((c) => ({ value: c.id, label: c.accountLabel ? `${c.label} · ${c.accountLabel}` : c.label })),
    ...(sync && !accounts.some((c) => c.id === sync.connection.id)
      ? [{ value: sync.connection.id, label: sync.connection.label }]
      : []),
  ];
  const channelOptions = [
    { value: "", label: t("issues.sync.channelEveryone") },
    ...(channels.data ?? [])
      .filter((c) => c.isMember || c.id === draft.channelId)
      .map((c) => ({ value: c.id, label: `#${c.name}` })),
  ];
  const save = () => {
    setTried(true);
    if (problem || action.isPending) return;
    if (!sync) {
      action.mutate(
        { type: "create", input: syncInputOf(project.id, draft) },
        {
          onSuccess: () => {
            toast.show(t("issues.sync.started"), "success");
            onClose();
          },
        },
      );
      return;
    }
    const patch = syncPatchOf(sync, draft);
    if (Object.keys(patch).length === 0) return onClose();
    action.mutate(
      { type: "update", syncId: sync.id, patch },
      {
        onSuccess: () => {
          toast.show(t("issues.sync.saved"), "success");
          onClose();
        },
      },
    );
  };
  if (!sync && accounts.length === 0)
    return (
      <>
        <DialogBody>
          <p className="small muted">
            <Trans
              i18nKey="issues.sync.noAccount"
              components={[<AppStoreLink key="l" className="ac-link" app={AZURE_DEVOPS} />]}
            />
          </p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("common.close")}
          </Button>
        </DialogFooter>
      </>
    );
  return (
    <>
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Locked when={action.isPending}>
          <DialogBody>
            {sync && <SyncStanding sync={sync} onRemove={() => setRemoving(true)} />}
            <Field label={t("issues.sync.account")} id="issue-sync-account">
              <Select
                value={draft.connectionId || undefined}
                onValueChange={(connectionId) => set({ connectionId })}
                options={accountOptions}
              />
            </Field>
            <Field
              label={t("issues.sync.adoProject")}
              id="issue-sync-project"
              example={t("issues.sync.adoProjectExample")}
              error={tried && problem === "adoProject" ? t("issues.sync.adoProjectNone") : undefined}
            >
              <Input
                value={draft.adoProject}
                onChange={(e) => set({ adoProject: e.target.value })}
                maxLength={SYNC_LIMITS.adoProject}
                autoComplete="off"
                autoFocus={!sync}
              />
            </Field>
            <Field label={t("issues.sync.areaPath")} id="issue-sync-area" example={t("issues.sync.areaPathExample")}>
              <Input
                value={draft.areaPath}
                onChange={(e) => set({ areaPath: e.target.value })}
                maxLength={SYNC_LIMITS.areaPath}
                autoComplete="off"
              />
            </Field>
            <Field label={t("issues.sync.sprints")} id="issue-sync-sprints" group>
              <Segmented
                label={t("issues.sync.sprints")}
                value={draft.iterations}
                onValueChange={(iterations) => set({ iterations })}
                options={[
                  { value: "current_next", label: t("issues.sync.sprintsCurrent") },
                  { value: "all_open", label: t("issues.sync.sprintsOpen") },
                ]}
              />
            </Field>
            <Field
              label={t("issues.sync.types")}
              id="issue-sync-types"
              group
              error={tried && problem === "types" ? t("issues.sync.typesNone") : undefined}
            >
              {/* biome-ignore lint/a11y/useSemanticElements: the checkboxes' group, named by its field's label */}
              <div className="issue-sync__types" role="group" aria-labelledby="issue-sync-types-label">
                {typeChoices(draft).map((type, k) => {
                  const id = `issue-sync-type-${k}`;
                  return (
                    <label key={type} htmlFor={id} className="issue-sync__type">
                      <Checkbox
                        id={id}
                        checked={draft.types.includes(type)}
                        onCheckedChange={(on) => set({ types: toggleType(draft.types, type, on) })}
                      />
                      <span>{type}</span>
                    </label>
                  );
                })}
              </div>
            </Field>
            <Field label={t("issues.sync.channel")} id="issue-sync-channel">
              <Select
                value={draft.channelId}
                onValueChange={(channelId) => set({ channelId })}
                options={channelOptions}
              />
            </Field>
            {action.isError && <Alert>{errorText(t, action.error)}</Alert>}
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button type="button" onClick={onClose} disabled={action.isPending}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={action.isPending} loading={action.isPending}>
            {sync ? t("common.save") : t("issues.sync.create")}
          </Button>
        </DialogFooter>
      </form>
      {removing && sync && (
        <RemoveSyncDialog
          sync={sync}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            onClose();
          }}
        />
      )}
    </>
  );
}

/** An existing sync's state: its switch with how it stands under it, then Sync now and Remove. */
function SyncStanding({ sync, onRemove }: { sync: IssueSync; onRemove: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useIssueSyncAction(org.id);
  const standing = useStandingText();
  const s = syncStanding(sync);
  return (
    <>
      <SettingRows dialog>
        <SettingRow title={t("issues.sync.on")} status={s.kind === "failed" ? undefined : standing(sync)}>
          <Switch
            checked={sync.active}
            disabled={action.isPending}
            onCheckedChange={(active) => action.mutate({ type: "update", syncId: sync.id, patch: { active } })}
          />
        </SettingRow>
      </SettingRows>
      {s.kind === "failed" && <Alert>{standing(sync)}</Alert>}
      <div className="ac-acts issue-sync__acts">
        <Button
          type="button"
          size="sm"
          icon="refresh"
          disabled={!sync.active || action.isPending}
          loading={action.isPending && action.variables?.type === "run"}
          onClick={() =>
            action.mutate({ type: "run", syncId: sync.id }, { onSuccess: () => toast.show(t("issues.sync.nowDone")) })
          }
        >
          {t("issues.sync.now")}
        </Button>
        <Button type="button" size="sm" variant="danger" icon="trash" disabled={action.isPending} onClick={onRemove}>
          {t("issues.sync.remove")}
        </Button>
      </div>
      {action.isError && <Alert>{errorText(t, action.error)}</Alert>}
    </>
  );
}

/** "Parar de sincronizar X?": its tasks stay on the board as ordinary tasks. */
function RemoveSyncDialog({
  sync,
  onClose,
  onRemoved,
}: {
  sync: IssueSync;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useIssueSyncAction(org.id);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !action.isPending && onClose()}
      title={t("issues.sync.removeTitle", { project: sync.project.name })}
      description={t("issues.sync.removeBody")}
      closeLabel={t("common.close")}
      size="sm"
    >
      {action.isError && (
        <DialogBody>
          <Alert>{errorText(t, action.error)}</Alert>
        </DialogBody>
      )}
      <DialogFooter>
        <Button type="button" onClick={onClose} disabled={action.isPending}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="danger"
          loading={action.isPending}
          disabled={action.isPending}
          onClick={() =>
            action.mutate(
              { type: "delete", syncId: sync.id },
              {
                onSuccess: () => {
                  toast.show(t("issues.sync.removed"));
                  onRemoved();
                },
              },
            )
          }
        >
          {t("issues.sync.remove")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Whether this person makes, changes, runs and removes syncs (ADR 0315 §6). */
export const useManagesSyncs = () => can(useOrg().org, "manage_connectors");
