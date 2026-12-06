// queue command group: deleteQueueItem / editQueueItem / lockQueueItemEdit / releaseQueueItemEdit /
// reorderQueueItem / setAutoDrain / setFollowupMode / sendQueuedNow (native rework; group-file
// boilerplate: see session-flow.ts).
// Decision logic drives core directly (the app-level queue API, batch 1); queueItemId == core's
// pendingInputId (one id space, no translation). Queue-change events are emitted by the core runtime
// and reach the v4 projection via gateway ingest -- this group needs no legacy broadcast hooks.
import type {
  CommandEnvelope,
  CommandPayloadMap,
  CommandResult,
} from "@zcode/shared/zcode-protocol-v4";
import { isHighspeedProviderId } from "@zcode/shared";
import { createModelExecutionContext } from "../../../session-execution/index.js";
import { mapAttachmentRefsToTurnAttachments } from "../attachment-refs.js";
import { inputIntentMetadataFromQueueItem } from "../input-intent.js";
import { startPromptTurn, turnBackgroundAttributionOf } from "../prompt-turn.js";
import { requireRecord } from "../record-access.js";
import type { V4CommandCoreHost } from "../types.js";
import {
  applyGoalCommand,
  parseGoalObjectiveFromCommandText,
  startManualCompact,
  V4GoalCompactRejectedError,
} from "./goal-compact.js";
import { resolveSessionFallbackModelSelection } from "../input-admission.js";
import { preemptActiveTurnAndWait } from "./session-flow.js";
import { V4CommandNoopError } from "../../v4-gateway.js";
import { commandExecutionContextOf } from "../executor.js";
export { V4SessionIdleTimeoutError } from "./session-flow.js";

/** sendQueuedNow cannot find the item's original text in the projection (already drained/deleted, or bad id) -> reject. */
export class V4QueueItemTextUnavailableError extends Error {
  constructor(queueItemId: string) {
    super(`v4 sendQueuedNow queue item text unavailable: ${queueItemId}`);
    this.name = "V4QueueItemTextUnavailableError";
  }
}

export class V4QueueItemReservedError extends Error {
  readonly reasonCode = "guard.queueItemReserved";
  constructor(queueItemId: string) {
    super(`v4 sendQueuedNow queue item already reserved: ${queueItemId}`);
    this.name = "V4QueueItemReservedError";
  }
}

export class V4QueuePromotionCommitError extends Error {
  readonly reasonCode = "fault.command.queuePromotionCommitFailed";
  constructor(queueItemId: string) {
    super(`v4 sendQueuedNow started but failed to remove queue item: ${queueItemId}`);
    this.name = "V4QueuePromotionCommitError";
  }
}

export class V4QueueItemNotEditableError extends Error {
  readonly reasonCode = "guard.queueItemNotEditable";
  constructor(queueItemId: string) {
    super(`v4 queue item is not editable: ${queueItemId}`);
    this.name = "V4QueueItemNotEditableError";
  }
}

/** Edit-locked items (composer edit state, docs/ui/composer-edit-mode.md) reject delete, reorder, send-now, and third-party rewrites. */
export class V4QueueItemEditLockedError extends Error {
  readonly reasonCode = "guard.queueItemEditLocked";
  constructor(queueItemId: string) {
    super(`v4 queue item is locked by composer edit: ${queueItemId}`);
    this.name = "V4QueueItemEditLockedError";
  }
}

/** The edit lock declared by editQueueItem was released or retaken: the submit must not clobber what others see afterwards. */
export class V4QueueEditLockLostError extends Error {
  readonly reasonCode = "guard.queueEditLockLost";
  constructor(queueItemId: string) {
    super(`v4 queue edit lock is no longer held: ${queueItemId}`);
    this.name = "V4QueueEditLockLostError";
  }
}

export class V4QueuePromotionLeaseUnavailableError extends Error {
  readonly reasonCode = "guard.queuePromotionBusy";
  constructor(activeLeaseId?: string) {
    super(
      activeLeaseId
        ? `v4 queue promotion is owned by another lease: ${activeLeaseId}`
        : "v4 queue promotion requires an idle Core runtime",
    );
    this.name = "V4QueuePromotionLeaseUnavailableError";
  }
}

async function deleteQueueItem(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["deleteQueueItem"];
  const record = requireRecord(host, envelope.sessionId);
  const queueItem = host.getQueueItem?.(record.app.sessionId, payload.queueItemId) ?? null;
  // Core rejects deletes of edit-locked items too; raise the discriminable guard here first so
  // it is not misreported as itemMissing.
  if (record.app.runtime.getPendingInputEditLock?.(payload.queueItemId)) {
    throw new V4QueueItemEditLockedError(payload.queueItemId);
  }
  // A miss (concurrent drain/duplicate-delete race) = noop, not a failure; keep the warn for observability.
  const removed = await record.app.removeQueueItem(payload.queueItemId);
  if (!removed) {
    host.logger?.warn?.("v4 deleteQueueItem missed", {
      queueItemId: payload.queueItemId,
      sessionId: record.app.sessionId,
    });
    // A miss used to return undefined, making the gateway report concurrent drains/duplicate deletes as accepted;
    // a queue recall-edit could then restore an already-consumed old projection into the composer.
    throw new V4CommandNoopError("queue.itemMissing");
  }
  if (queueItem) {
    host.deleteQueuedTurnExecution?.(record.app.sessionId, queueItem.sourceCommandId);
  }
  return undefined;
}

async function editQueueItem(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["editQueueItem"];
  const record = requireRecord(host, envelope.sessionId);
  const queueItem = host.getQueueItem?.(record.app.sessionId, payload.queueItemId) ?? null;
  if (queueItem?.kind === "compact") {
    // compact is a typed maintenance intent; letting its text change would disguise it as plain input
    // while commandKind stays compact, producing compression side effects inconsistent with the UI copy at consume time.
    throw new V4QueueItemNotEditableError(payload.queueItemId);
  }
  // Attachment refs resolve before the write-back: a dead reference must surface before the
  // queue item is rewritten.
  const attachments = payload.attachments
    ? await mapAttachmentRefsToTurnAttachments(record.app, payload.attachments)
    : undefined;
  // The user changed the model while editing: the Highspeed card and staged credentials frozen
  // at enqueue time must not override the newer choice.
  const modelChanged =
    payload.modelSelection !== undefined &&
    JSON.stringify(payload.modelSelection) !== JSON.stringify(queueItem?.modelSelection);
  // The core reducer updates in place by id (position kept); a miss = noop + warn (same race semantics as delete).
  const result = await record.app.editQueueItem(payload.queueItemId, payload.newText, {
    ...(payload.editorId ? { editorId: payload.editorId } : {}),
    ...(payload.attachments
      ? {
          attachmentRefs: payload.attachments.map((ref) => ({ ...ref })),
          ...(attachments ? { attachments } : {}),
        }
      : {}),
    ...(payload.conversationQuotes ? { conversationQuotes: payload.conversationQuotes } : {}),
    ...(payload.modelSelection ? { modelSelection: payload.modelSelection } : {}),
    ...(payload.mode ? { mode: payload.mode } : {}),
    ...(payload.planEnabled !== undefined ? { planEnabled: payload.planEnabled } : {}),
    ...(modelChanged ? { dropHighspeed: true } : {}),
  });
  if (result === "editLocked") throw new V4QueueItemEditLockedError(payload.queueItemId);
  if (result === "lockLost") throw new V4QueueEditLockLostError(payload.queueItemId);
  if (result === "missing") {
    host.logger?.warn?.("v4 editQueueItem missed", {
      queueItemId: payload.queueItemId,
      sessionId: record.app.sessionId,
    });
    // The edit state turns stale on this (item consumed or deleted); a miss must not read as saved.
    throw new V4CommandNoopError("queue.itemMissing");
  }
  if (modelChanged && queueItem) {
    host.deleteQueuedTurnExecution?.(record.app.sessionId, queueItem.sourceCommandId);
  }
  // A submitted edit also unlocks; when the locked item was the queue head, re-evaluate auto-continuation.
  await host.afterLegacyStateMutation?.(record, "queue_item_edited");
  return undefined;
}

/**
 * Applies the edited model/mode to the other queued items (docs/ui/composer-edit-mode.md).
 * Each item goes through editQueueItem's in-place rewrite inside one command; the body defaults
 * to core keeping the original input. Items promoted, deleted, or edit-locked while the dialog
 * was open are skipped silently -- the user's intent only covers still-waiting items.
 */
async function applyQueueItemsConfig(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["applyQueueItemsConfig"];
  const record = requireRecord(host, envelope.sessionId);
  let applied = 0;
  for (const queueItemId of payload.queueItemIds) {
    const queueItem = host.getQueueItem?.(record.app.sessionId, queueItemId) ?? null;
    if (!queueItem || queueItem.kind === "compact" || queueItem.dispatch.state !== "queued") {
      continue;
    }
    const modelChanged =
      payload.modelSelection !== undefined &&
      JSON.stringify(payload.modelSelection) !== JSON.stringify(queueItem.modelSelection);
    const result = await record.app.editQueueItem(queueItemId, undefined, {
      ...(payload.modelSelection ? { modelSelection: payload.modelSelection } : {}),
      ...(payload.mode ? { mode: payload.mode } : {}),
      ...(modelChanged ? { dropHighspeed: true } : {}),
    });
    if (result !== "edited") continue;
    applied += 1;
    if (modelChanged) host.deleteQueuedTurnExecution?.(record.app.sessionId, queueItem.sourceCommandId);
  }
  if (applied === 0) throw new V4CommandNoopError("queue.itemMissing");
  return undefined;
}

/** Composer edit state locks a queued item: auto-continuation pauses before it, and every end sees the lock owner. */
async function lockQueueItemEdit(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["lockQueueItemEdit"];
  const record = requireRecord(host, envelope.sessionId);
  const queueItem = host.getQueueItem?.(record.app.sessionId, payload.queueItemId) ?? null;
  if (queueItem?.kind === "compact") throw new V4QueueItemNotEditableError(payload.queueItemId);
  const result = await record.app.lockQueueItemEdit(payload.queueItemId, {
    editorId: payload.editorId,
    clientId: envelope.clientId,
    // inputOrigin is Host-trusted; it only tells other ends whether the lock came from desktop or phone.
    ...(envelope.inputOrigin ? { inputOrigin: envelope.inputOrigin } : {}),
  });
  if (result === "reserved") throw new V4QueueItemReservedError(payload.queueItemId);
  if (result === "lockedByOther") throw new V4QueueItemEditLockedError(payload.queueItemId);
  if (result === "missing") throw new V4CommandNoopError("queue.itemMissing");
  return undefined;
}

/** Releases the edit lock: initiator cancel/refresh self-healing, or manual release from another end while the initiator is offline. */
async function releaseQueueItemEdit(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["releaseQueueItemEdit"];
  const record = requireRecord(host, envelope.sessionId);
  const released = await record.app.releaseQueueItemEdit(payload.queueItemId);
  if (!released) throw new V4CommandNoopError("queue.editLockMissing");
  // The locked item may be the queue head: re-evaluate auto-continuation after unlocking, or an idle session stalls here forever.
  await host.afterLegacyStateMutation?.(record, "queue_edit_lock_released");
  return undefined;
}

async function reorderQueueItem(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["reorderQueueItem"];
  const record = requireRecord(host, envelope.sessionId);
  if (record.app.runtime.getPendingInputEditLock?.(payload.queueItemId)) {
    throw new V4QueueItemEditLockedError(payload.queueItemId);
  }
  // beforeQueueItemId = null -> move to the end (protocol and app API share the shape; pass through).
  const moved = await record.app.reorderQueueItem(payload.queueItemId, payload.beforeQueueItemId);
  if (!moved) {
    host.logger?.warn?.("v4 reorderQueueItem missed", {
      queueItemId: payload.queueItemId,
      sessionId: record.app.sessionId,
    });
  }
  return undefined;
}

async function setAutoDrain(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["setAutoDrain"];
  const record = requireRecord(host, envelope.sessionId);
  await record.app.setQueueAutoDrain(payload.autoDrain);
  if (payload.autoDrain) {
    // Flipping the authorization bit is not enough: an idle-paused queue has no active turn to start its head. Reuse the CLI
    // authoritative ready hook: arm when busy; when idle, promote at once via the sendQueuedNow atomic path.
    await host.afterLegacyStateMutation?.(record, "queue_auto_drain_resumed");
  }
  return undefined;
}

async function setFollowupMode(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["setFollowupMode"];
  const record = requireRecord(host, envelope.sessionId);
  await record.app.setFollowupMode(payload.mode);
  return undefined;
}

/**
 * sendQueuedNow：reserve → Core promotion lease → stop barrier → start/promote → remove。
 * - The full QueueItem must be read; a text-only fallback drops sourceCommandId/attachments/client/order -- forbidden.
 * - stop reuses session-flow semantics: goal-pause barrier (else the queue cannot drain before the verifier acks the abort)
 *   -> abort; abort without await.
 * - wait-for-idle semantics: the lock releases in the background turn's finally (prompt-turn header, note 3);
 *   resending right after abort hits "A prompt is already running" -- poll until the lock releases.
 * - Any failure before start releases the reservation and keeps the original item in place; remove only after start succeeds.
 */
async function sendQueuedNow(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["sendQueuedNow"];
  const record = requireRecord(host, envelope.sessionId);
  const reservationId = envelope.commandId;
  const autoDrainPromotion = commandExecutionContextOf(envelope)?.autoDrainPromotion === true;
  const foregroundPromotionLeaseId = `queue-promotion:${reservationId}`;
  const traceOptions = { traceContext: record.traceContext };
  let queueItemReserved = false;
  let startAdmitted = false;
  let leaseReleaseOwnedByBackground = false;
  let foregroundPromotionLeaseAcquired = false;
  try {
    const queueItem = host.getQueueItem?.(record.app.sessionId, payload.queueItemId) ?? null;
    if (queueItem === null) {
      throw new V4QueueItemTextUnavailableError(payload.queueItemId);
    }
    const acquirePromotionLease = (mode: "after-current" | "idle-only"): void => {
      const leaseResult = record.app.runtime.acquireForegroundPromotionLease({
        leaseId: foregroundPromotionLeaseId,
        mode,
        promotedInputId: queueItem.sourceCommandId,
      });
      if (leaseResult.kind !== "acquired") {
        throw new V4QueuePromotionLeaseUnavailableError(
          leaseResult.kind === "conflict" ? leaseResult.leaseId : undefined,
        );
      }
      foregroundPromotionLeaseAcquired = true;
    };
    // Edit-locked items must not be promoted; auto-drain uses this to pause only, never to misread the queue as failed.
    if (record.app.runtime.getPendingInputEditLock?.(payload.queueItemId)) {
      throw new V4QueueItemEditLockedError(payload.queueItemId);
    }
    if (autoDrainPromotion) acquirePromotionLease("idle-only");
    if (!(await record.app.reserveQueueItem(payload.queueItemId, reservationId, traceOptions))) {
      // There is an await window between reserve and lock; a lock race still raises the discriminable lock error.
      if (record.app.runtime.getPendingInputEditLock?.(payload.queueItemId)) {
        throw new V4QueueItemEditLockedError(payload.queueItemId);
      }
      throw new V4QueueItemReservedError(payload.queueItemId);
    }
    queueItemReserved = true;
    const objective =
      queueItem.kind === "sendGoalCommand"
        ? parseGoalObjectiveFromCommandText(queueItem.text)
        : undefined;
    if (queueItem.kind === "sendGoalCommand" && !objective) {
      throw new V4GoalCompactRejectedError("emptyObjective", "Usage: /goal <objective>");
    }
    const attachments =
      queueItem.kind === "compact"
        ? undefined
        : await mapAttachmentRefsToTurnAttachments(record.app, queueItem.attachments);
    if (!autoDrainPromotion) acquirePromotionLease("after-current");
    if (!autoDrainPromotion) {
      await preemptActiveTurnAndWait(host, record, {
        abortMessage: "v4 sendQueuedNow preempts active turn",
        goalPausedMutationReason: "send_queued_now_goal_paused",
        preserveQueueAutoDrainOnCancel: true,
        // Send-queued-now inserts new input rather than halting the mission: the goal stays
        // active and the post-turn goal loop resumes after the promoted prompt completes.
        suppressGoalPauseOnCancel: true,
      });
    }
    if (
      !(await record.app.markQueueItemPromoting(payload.queueItemId, reservationId, traceOptions))
    ) {
      throw new V4QueueItemReservedError(payload.queueItemId);
    }
    if (queueItem.kind === "compact") {
      // Legacy promotion passed only commandId, losing the enqueue-time intent; restore the full intent like plain input does and never re-read the Composer.
      const intent = inputIntentMetadataFromQueueItem(queueItem, queueItem.text);
      intent.modelSelection ??= resolveSessionFallbackModelSelection(record);
      await startManualCompact(host, record, {
        inputId: queueItem.sourceCommandId,
        foregroundPromotionLeaseId,
        intent,
      });
      leaseReleaseOwnedByBackground = true;
    } else if (queueItem.kind === "sendGoalCommand") {
      const intent = inputIntentMetadataFromQueueItem(queueItem, objective ?? queueItem.text);
      const goalContinuationWillStart = !(
        intent.planEnabled ??
        record.app.runtime?.getPlanEnabled?.() ??
        record.app.getMode?.() === "plan"
      );
      await applyGoalCommand(host, record, {
        displayText: queueItem.text,
        foregroundPromotionLeaseId,
        inputId: queueItem.sourceCommandId,
        intent,
        objective: objective!,
      });
      leaseReleaseOwnedByBackground = goalContinuationWillStart;
    } else {
      const intent = inputIntentMetadataFromQueueItem(queueItem, queueItem.text);
      // Manual promotion may add fresh execution material for the same card; different cards are ignored, avoiding cross-card credential swaps.
      const refreshedHighspeedMatchesQueue =
        payload.highspeedMeta !== undefined &&
        queueItem.highspeed !== undefined &&
        payload.highspeedMeta.cardId === queueItem.highspeed.cardId &&
        payload.highspeedMeta.taskId === queueItem.highspeed.taskId;
      const ordinarySelection = isHighspeedProviderId(intent.modelSelection?.providerId)
        ? resolveSessionFallbackModelSelection(record)
        : intent.modelSelection;
      // Root cause: older builds persisted the temporary Highspeed Selection onto the
      // QueueItem; after a process upgrade the execution bundle is necessarily lost. Without
      // migrating at the promotion boundary the turn keeps the internal Provider and fails.
      intent.modelSelection = ordinarySelection;
      if (refreshedHighspeedMatchesQueue && payload.highspeedMeta) {
        intent.highspeed = payload.highspeedMeta;
      }
      // Credentials never enter the queue's persisted face: prefer the complete bundle supplied
      // with this refresh, else the CLI's in-memory stash.
      const refreshedExecution =
        refreshedHighspeedMatchesQueue && payload.modelSelection && payload.modelExecution
          ? { modelSelection: payload.modelSelection, modelExecution: payload.modelExecution }
          : undefined;
      const stagedExecution =
        refreshedExecution ??
        host.readQueuedTurnExecution?.(record.app.sessionId, queueItem.sourceCommandId);
      // Root cause: QueueItem.modelSelection used to carry both the ordinary model and the
      // temporary Highspeed model, letting edit-restore and downgrade targets pollute each
      // other. The bundle is applied only at the promotion boundary; on failure the queue item
      // keeps its own ordinary Selection (spec rule 9).
      const highspeedStillValid =
        intent.highspeed !== undefined &&
        intent.highspeed.expiresAt > Date.now() &&
        stagedExecution !== undefined &&
        isHighspeedProviderId(stagedExecution.modelSelection.providerId);
      if (highspeedStillValid && stagedExecution) {
        intent.modelSelection = stagedExecution.modelSelection;
      } else if (intent.highspeed) {
        if (intent.highspeed.expiresAt > Date.now()) {
          // Root cause: a queue item with a still-valid card silently fell back to the plain
          // model at promotion; the old warn only covered provider-install failures and could
          // not tell a missing credential stash from an expired card.
          host.logger?.warn?.("v4 queued Highspeed execution unavailable; using queued model", {
            cardId: intent.highspeed.cardId,
            queueItemId: queueItem.queueItemId,
            reason: "execution_missing",
            sessionId: record.app.sessionId,
          });
        }
        // The fallback must rewrite the Selection too: dropping only the card flag leaves the turn on the speed-up provider with no credentials.
        // Shares the retry/edit fallback resolver (spec 3, rule 13).
        delete intent.highspeed;
        host.deleteQueuedTurnExecution?.(record.app.sessionId, queueItem.sourceCommandId);
      }
      // The fallback target unifies on the ordinary Selection above (rule 9). A new queue item's
      // bundle target already matches; for an older send-now item whose card the service still
      // holds, the Renderer re-prepared against the persisted temporary Provider, so retarget
      // here and keep the downgrade off the internal Provider.
      const turnExecution =
        highspeedStillValid && stagedExecution
          ? {
              ...stagedExecution.modelExecution,
              ...(stagedExecution.modelExecution.selectionFallback
                ? {
                    selectionFallback: {
                      ...stagedExecution.modelExecution.selectionFallback,
                      target: ordinarySelection,
                    },
                  }
                : {}),
            }
          : undefined;
      const started = await startPromptTurn(host, record, {
        content: queueItem.text,
        inputId: queueItem.sourceCommandId,
        // A manual promotion that actually preempts the old execution is a human steer too; automatic drain never sets this mark.
        ...(preempted && !attachments?.length ? { inputPresentation: "user_steer" as const } : {}),
        intent,
        requireIdle: true,
        // Root cause: promotion used to replay only inputId and the denylist, dropping the
        // trusted automation attribution.
        ...turnBackgroundAttributionOf({ automationId: queueItem.automationId }),
        toolDisallowlist: queueItem.toolDisallowlist,
        ...(turnExecution ? { modelExecution: createModelExecutionContext(turnExecution) } : {}),
        ...(attachments ? { attachments } : {}),
      });
      // Legacy fake apps/compat commands may not return an admission receipt; real apps validate started
      // at Core admission. Only an explicit queued/rejected proves the promotion did not start.
      if (started.admission.kind === "queued" || started.admission.kind === "rejected") {
        throw new V4QueuePromotionLeaseUnavailableError();
      }
      // Credentials froze into Core with this turn; destroy the stash on success, keep it on failure so a retry can still speed up.
      host.deleteQueuedTurnExecution?.(record.app.sessionId, queueItem.sourceCommandId);
    }
    startAdmitted = true;
    const removed = await record.app.removeQueueItem(payload.queueItemId, {
      reason: "promoted",
      reservationId,
      ...traceOptions,
    });
    if (!removed) throw new V4QueuePromotionCommitError(payload.queueItemId);
    if (queueItem.kind === "compact") {
      // A no-op compact can finish before the promoting item is deleted; its ready hook still sees
      // dispatch=promoting and cannot consume the next typed intent. Passing the mutation
      // boundary once more after the delete closes the race; normal slow compacts have a live controller and never double-drain.
      await host.afterLegacyStateMutation?.(record, "queue_compact_promoted");
    }
    return undefined;
  } finally {
    if (foregroundPromotionLeaseAcquired && !leaseReleaseOwnedByBackground) {
      record.app.runtime.releaseForegroundPromotionLease(foregroundPromotionLeaseId);
    }
    // Once start is admitted, never release: on a remove error the other side would re-execute; keep
    // promoting for explicit resync/failure handling. A failure before start rolls back to queued safely.
    if (queueItemReserved && !startAdmitted) {
      await record.app.releaseQueueItemReservation(
        payload.queueItemId,
        reservationId,
        traceOptions,
      );
    }
  }
}

export const queueHandlers = {
  applyQueueItemsConfig,
  deleteQueueItem,
  editQueueItem,
  lockQueueItemEdit,
  releaseQueueItemEdit,
  reorderQueueItem,
  setAutoDrain,
  setFollowupMode,
  sendQueuedNow,
};
