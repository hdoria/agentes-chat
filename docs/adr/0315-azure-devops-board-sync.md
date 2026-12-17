# 0315. The task board mirrors Azure DevOps work items

- Status: Accepted
- Date: 2026-12-17
- Extends: ADR 0171 (task projects), ADR 0170 (the Azure DevOps connector, addendum of 2026-12-17), ADR 0005 (the
  outbox), ADR 0151 (who sees a task)

## Context

A team that plans in Azure DevOps (a client's Boards, its sprints and its process) wants its work on this workspace's
task board, where its agents and people already work. Until now an agent copied work items in with `create_issue` on
a daily routine: the copies drifted between runs, a card moved by hand said nothing about the work item, the agent
guessed duplicates by a number in the title, and every run cost a model's turns. The board itself knows no outside
system: a task has no outside id, and only a person or an agent writes one.

## Decision

1. **One way, from Azure DevOps.** Azure DevOps is the source of truth: the server reads work items and creates,
   updates and moves their tasks; nothing on the board writes to Azure DevOps. A task is updated only when its work
   item changed there (its `System.Rev`), so a card moved by hand stays where it is until its work item next changes.
   Writing back (a moved card changing a state) is left for later.

2. **A sync links one board project to one Azure DevOps scope.** `issue_syncs` (org-owned): the board project
   (`project_id`, ADR 0171), the Azure DevOps connection (`connection_id`, one of the workspace's accounts), its
   project (`ado_project`), an optional area path (`area_path`, matched with `UNDER`), the sprints (`iterations`:
   `current_next`, the team's current sprint and the next one, or `all_open`, every work item not in a Completed or
   Removed state), the work item types (`types`, default User Story and Bug), the channel whose readers see its tasks
   (`channel_id`, ADR 0151; none: the whole workspace), `active`, `last_synced_at`, `last_error`, who made it. One sync
   per (connection, Azure DevOps project, area path). A connection signed in again (a new row, ADR 0016) carries its
   syncs over in `storeConnection`, as it carries agents' grants.

3. **The mirror on a task.** `issues` gains `external_kind` (`azure_devops`), `external_id` (`<organization>:<id>`,
   unique per workspace with the kind), `external_url` (the work item's page), `external_rev`, `external_state` (its
   state's own name, shown on the card) and `external_sync_id` (set null when the sync goes). What a sync writes, from
   the work item:
   - title; description as text (Description, then Repro Steps for a bug, then Acceptance Criteria under a heading),
     from HTML;
   - status by the state's category in its type's workflow (`_apis/wit/workitemtypes/{type}/states`): Proposed →
     `todo`, InProgress → `in_progress`, Resolved → `in_review`, Completed → `done`, Removed → `canceled`; a status
     change puts the task at the top of its stage's first column, a column chosen by hand within the same stage stays;
   - priority (1 → high, 2 → normal, 3 and 4 → low); labels from its tags and type (at most 20, as every task's);
   - the assignee, when Assigned To's address is a member's email (else none, and the card shows the name from Azure
     DevOps); a target or due date when there is one;
   - its parent task, when the parent is mirrored by the same sync.

4. **Who writes.** A sync is its own author, `{ type: "sync", syncId }` beside people and agents: activity reads "Azure
   DevOps", `created_by_type` is `sync`. A sync's writes start no agent and fire no routine (a first sync of a hundred
   work items is not a hundred events); people assigned are notified as by any assignment.

5. **When it runs.** Every 5 minutes for each active sync, as an outbox job (`issue_sync.pull`, one per sync and
   window, ADR 0005), and at once on "Sync now" and when a sync is made. A run asks WIQL for the scope, reads the work
   items in batches of 200 (at most 1,000 a sync) and writes what changed. The sync's tasks still open are read too,
   in scope or not, so a work item closed after its sprint ended still reaches done; a done or canceled one that left
   the scope is no longer read. A mirrored task deleted on the board comes back at the next run while its work item
   is in scope (the mirror shows Azure DevOps): to keep it off the board, narrow the sync's scope. A refused token puts
   the sync in error (its `last_error`, said on the board) and the connection to reconnect, as every tool call does;
   an unexpected failure is also logged with the sync's and the work item's ids. A workspace closed since a run was
   queued is not written to. A sync moves to another account only of the same organization, since its tasks are keyed
   by it.

6. **Who manages it.** Whoever may manage connectors (`manage_connectors`) makes, changes, runs and removes a sync, from
   a board project's menu ("Sincronizar com Azure DevOps"). Removing a sync leaves its tasks on the board as ordinary
   tasks.

7. **What people see.** A mirrored card shows its work item's number and state (`AzDO 397903 · Active`) linking to
   Azure DevOps; the task page says it is mirrored, what comes from there, when it last synced, and links out. The
   phone shows the same chip and line; making a sync is on the web (an admin's setup).

## Consequences

- The board shows a client's sprint as it is in Azure DevOps within 5 minutes, with no model call and no agent turn.
- Edits on the board to mirrored fields last until the work item changes there: the task page says so.
- The agent routine that copied work items is no longer needed; its tasks are replaced by the mirror's.
- Another source (Jira, GitHub Issues) is another `external_kind` and another pull on the same columns.
