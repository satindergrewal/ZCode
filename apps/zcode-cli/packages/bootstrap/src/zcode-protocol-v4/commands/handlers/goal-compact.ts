// goal/compact command group: compact / sendGoalCommand / pauseGoal / resumeGoal.
// Semantics carried from legacy server-operations compactSession/goalSession/continueGoalAfterChange;
// decision logic (compact dedup / active-turn barrier / goal continuation) drives core directly, no legacy protocol ops.
//
// Mapping to the legacy path (the fidelity baseline):
// - compactSession（server-operations.ts:1805）→ compact
// - goalSession action:"set" (:1919, duplicate-set replace convergence included) -> sendGoalCommand
// - goalSession action:"resume"（:1980）→ resumeGoal
// - continueGoalAfterChange / runGoalContinuationInBackground (:2204-2269) -> this group's private shared helper
import type {
  CommandEnvelope,
  CommandPayloadMap,
  CommandResult,
} from "@zcode/shared/zcode-protocol-v4";
import type { SteerTurnOptions, SubmitPromptOptions } from "../../../app/types.js";
import { runWithSessionResidencyFinalization } from "../../../session-execution/index.js";
import { inputIntentMetadata } from "../input-intent.js";
import { MODEL_UNAVAILABLE_REASON_CODE, resolveModelUnavailableMessage } from "../prompt-turn.js";
import { requireRecord } from "../record-access.js";
import type { V4CommandCoreHost, V4SessionRecordView } from "../types.js";
import {
  applyHeldQueueDisposition,
  enqueueDeferredInputForBusyWork,
  resolveSubmittedExecutionState,
  V4InputAdmissionRejectedError,
} from "../input-admission.js";

/** This group's verdict rejections (the gateway catches into ACK failed, message passed to the client). */
export class V4GoalCompactRejectedError extends Error {
  constructor(
    readonly reasonCode:
      | "activeTurn"
      | "compactOperationLock"
      | "restoreWarning"
      | "guard.planGoalMutuallyExclusive"
      | "emptyObjective"
      | typeof MODEL_UNAVAILABLE_REASON_CODE,
    message: string,
  ) {
    super(message);
    this.name = "V4GoalCompactRejectedError";
  }
}

// Before a manual compact is really registered in its background turn, the next command may already have completed admission.
// Keying on runtime activeTurn alone leaves a tiny duplicate-compact window; the controller WeakSet only closes
// the operation lock's synchronous gap, never duplicating queue or lifecycle state.
const manualCompactControllers = new WeakSet<AbortController>();

/**
 * compact: manual context compaction; the model selection is pinned at the command-admission
 * boundary, no instructions variant (the v4 payload is the empty object).
 *
 * Barrier semantics:
 * 1. running / goal verifier / goal continuation / tool work -> typed compact intent into the FIFO.
 * 2. held queue -> append at the tail, never bypassing existing future intents.
 * 3. a running or queued compact exists -> compactOperationLock, no duplicate compaction.
 */
async function compact(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const record = requireRecord(host, envelope.sessionId);
  const activeTurn = record.app.runtime.getActiveTurnInfo();
  const activeController = record.activeAbortController;
  if (
    activeTurn?.kind === "compact" ||
    (activeController ? manualCompactControllers.has(activeController) : false) ||
    host.hasQueueItemKind?.(record.app.sessionId, "compact")
  ) {
    host.logger?.info?.("v4 compact already running or queued, rejected", {
      commandId: envelope.commandId,
      sessionId: record.app.sessionId,
      workspacePath: record.workspace.workspacePath,
    });
    throw new V4GoalCompactRejectedError(
      "compactOperationLock",
      "Compact is already running or queued",
    );
  }
  if (record.restoreWarning) {
    // Same gate as prompt-turn: a failed-restore session must not silently continue writing (compact turns included).
    throw new V4GoalCompactRejectedError("restoreWarning", record.restoreWarning.message);
  }

  // 旧 compact 没有携带选择，导致菜单 B 被忽略；旧客户端也在此固定会话选择，
  // 不能等模型就绪或排队结束后再读可变 Session。只取模型，不消费草稿模式/Plan。
  const payload = envelope.payload as CommandPayloadMap["compact"];
  const modelSelection = structuredClone(
    resolveSubmittedExecutionState(record, payload).modelSelection,
  );
  const routingMode = host.getInputRoutingMode?.(record.app.sessionId) ?? null;
  const busy = Boolean(record.activeAbortController) || Boolean(activeTurn);
  if (busy || routingMode === "enqueue" || routingMode === "guide" || routingMode === "choice") {
    const intent = inputIntentMetadata(envelope, {
      requestedDelivery: "queue",
      text: "/compact",
      modelSelection,
    });
    const queueOptions = {
      commandKind: "compact" as const,
      inputId: envelope.commandId,
      intent,
      queryId: envelope.commandId as NonNullable<SteerTurnOptions["queryId"]>,
    };
    if (await enqueueDeferredInputForBusyWork(record, "/compact", queueOptions)) {
      return undefined;
    }
    const queued = await record.app.steerTurn("/compact", {
      ...queueOptions,
      delivery: "queue",
    });
    if (queued.kind === "rejected") {
      throw new V4InputAdmissionRejectedError(
        queued.reason === "input_too_large"
          ? "proto.payloadTooLarge"
          : queued.reason === "empty_input"
            ? "proto.invalidPayload"
            : "fault.command.inputRejected",
        `compact input queue rejected: ${queued.reason}`,
      );
    }
    return undefined;
  }

  await startManualCompact(host, record, {
    inputId: envelope.commandId,
    intent: inputIntentMetadata(envelope, {
      requestedDelivery: "startNow",
      text: "/compact",
      modelSelection,
    }),
  });
  return undefined;
}

/** Queue promotion and the direct command share the single manual-compact start path. */
export async function startManualCompact(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  params: {
    inputId: string;
    intent: NonNullable<SubmitPromptOptions["intent"]>;
    foregroundPromotionLeaseId?: string;
  },
): Promise<void> {
  if (record.restoreWarning) {
    throw new V4GoalCompactRejectedError("restoreWarning", record.restoreWarning.message);
  }
  // After cold restore the user may trigger /compact directly (no sendText first), and a queued
  // compact promotion no longer passes sendText's preflight either; share sendText's model
  // admission and reject before admission when the model is missing from the Registry, so a
  // compact never dies on Core's internal registry error text.
  rejectUnavailableModel(record, params.intent.modelSelection);
  const abortController = new AbortController();
  // The real model request runs in the background, but Stop still
  // interrupts via record.activeAbortController. Without registering the controller, the compaction request runs to natural completion.
  record.activeAbortController = abortController;
  manualCompactControllers.add(abortController);
  void runWithSessionResidencyFinalization(record, () =>
    runCompactTurnInBackground(host, record, {
      ...params,
      abortController,
    }),
  ).catch(() => {
    // Background compact errors degrade through the event stream (CompactStarted / terminal markers); this backstop prevents unhandled rejections.
  });
}

async function runCompactTurnInBackground(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  params: {
    abortController: AbortController;
    foregroundPromotionLeaseId?: string;
    inputId: string;
    intent: NonNullable<SubmitPromptOptions["intent"]>;
  },
): Promise<void> {
  const startedAt = Date.now();
  let mutationReason = "session_compacted";
  let lifecycleStatus: "success" | "failed" | "cancelled" = "success";
  host.logger?.info?.("v4 background compact started", {
    inputId: params.inputId,
    sessionId: record.app.sessionId,
    workspacePath: record.workspace.workspacePath,
  });
  try {
    await record.app.submitPrompt("/compact", {
      abortSignal: params.abortController.signal,
      inputId: params.inputId,
      intent: params.intent,
    });
  } catch (error) {
    lifecycleStatus = params.abortController.signal.aborted ? "cancelled" : "failed";
    mutationReason =
      lifecycleStatus === "cancelled" ? "session_compact_cancelled" : "session_compact_failed";
    if ((host.getQueueLength?.(record.app.sessionId) ?? 0) > 0) {
      try {
        // A queued compact is a FIFO barrier; if auto-drain continues after a failure/Stop,
        // later text would bypass the user's explicit maintenance intent. Switch to held, as with a plain Stop.
        await record.app.setQueueAutoDrain(false);
      } catch (holdError) {
        host.logger?.warn?.("v4 compact failed to hold following queue", {
          error: holdError instanceof Error ? holdError.message : String(holdError),
          inputId: params.inputId,
          sessionId: record.app.sessionId,
        });
      }
    }
    host.logger?.warn?.("v4 background compact failed", {
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
      inputId: params.inputId,
      sessionId: record.app.sessionId,
      workspacePath: record.workspace.workspacePath,
    });
  } finally {
    if (params.foregroundPromotionLeaseId) {
      record.app.runtime.releaseForegroundPromotionLease(params.foregroundPromotionLeaseId);
    }
    manualCompactControllers.delete(params.abortController);
    if (record.activeAbortController === params.abortController) {
      // The ready boundary (critical): once compact ends, release the active lock before broadcasting;
      // else a queued prompt or the next /compact briefly hits the stale controller at the ready boundary.
      record.activeAbortController = undefined;
    }
  }
  try {
    // compact has no user message, so unpinning cannot rely on SessionInputPromoted; whether the lifecycle
    // succeeded/failed/was cancelled, a timeline command fact keeps the restart from re-prompting the executed command.
    await host.recordPersistentCommandFact?.(
      record.app.sessionId,
      "timeline",
      {
        commandId: params.inputId,
        status: "accepted",
        revisionAtDecision: 0,
      },
      { lifecycleStatus },
    );
  } catch (error) {
    // The compact already ran; a dedup-bypass write failure must not masquerade as a model-execution failure.
    host.logger?.warn?.("v4 compact persistent command fact failed", {
      commandId: params.inputId,
      error: error instanceof Error ? error.message : String(error),
      sessionId: record.app.sessionId,
    });
  }
  // The legacy path called afterStateMutation here -> replaced by the equivalent hook (dies with the legacy broadcast).
  await host.afterLegacyStateMutation?.(record, mutationReason);
}

/**
 * sendGoalCommand: set/update the goal (legacy goalSession action:"set").
 *
 * Barrier semantics (legacy-faithful + v4 queue additions):
 * 1. active turn -> enqueue as sendGoalCommand: /goal writes target state, it is not a plain prompt;
 *    the target cannot be rewritten mid-run, but must not be dropped either. The queue item keeps its command identity for the ready boundary.
 * 2. Duplicate sets converge to replace (critical): a `/goal new target` in the box is the user's
 *    explicit new goal; demanding replace again with one existing would leave the DB on the old goal while
 *    the user believes it changed. An existing target takes the replace path (the difference is only the broadcast reason).
 */
async function sendGoalCommand(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["sendGoalCommand"];
  const record = requireRecord(host, envelope.sessionId);
  const objective = payload.text.trim();
  if (objective.length === 0) {
    throw new V4GoalCompactRejectedError("emptyObjective", "Usage: /goal <objective>");
  }
  const submittedExecutionState = resolveSubmittedExecutionState(record, payload);
  if (submittedExecutionState.planEnabled) {
    throw new V4GoalCompactRejectedError(
      "guard.planGoalMutuallyExclusive",
      "Plan and Goal cannot be active at the same time.",
    );
  }
  const submissionIntent = (options: Parameters<typeof inputIntentMetadata>[1]) =>
    inputIntentMetadata(envelope, { ...options, ...submittedExecutionState });
  const routingMode = host.getInputRoutingMode?.(record.app.sessionId) ?? null;
  if (record.activeAbortController || routingMode === "enqueue" || routingMode === "guide") {
    // /goal is target control; the target must not be written during an active turn.
    // But product semantics let running/compacting/goal-verifier enqueue. The busy projection can
    // precede controller registration, so consume inputRouting too; commandKind keeps the control-command identity,
    // consumed later as sendGoalCommand, never a plain user prompt.
    const queuedText = goalCommandQueueText(payload.displayText, objective);
    if (
      await enqueueDeferredInputForBusyWork(record, queuedText, {
        commandKind: "sendGoalCommand",
        inputId: envelope.commandId,
        queryId: envelope.commandId as SteerTurnOptions["queryId"],
        intent: submissionIntent({ requestedDelivery: "queue", text: objective }),
      })
    ) {
      return undefined;
    }
    const queued = await record.app.steerTurn(queuedText, {
      commandKind: "sendGoalCommand",
      inputId: envelope.commandId,
      queryId: envelope.commandId as SteerTurnOptions["queryId"],
      intent: submissionIntent({ requestedDelivery: "queue", text: objective }),
    });
    if (queued.kind === "rejected") {
      throw new V4InputAdmissionRejectedError(
        queued.reason === "input_too_large"
          ? "proto.payloadTooLarge"
          : queued.reason === "empty_input"
            ? "proto.invalidPayload"
            : "fault.command.inputRejected",
        `goal input queue rejected: ${queued.reason}`,
      );
    }
    return undefined;
  }
  await applyGoalCommand(host, record, {
    displayText: goalCommandQueueText(payload.displayText, objective),
    heldQueueDisposition: payload.heldQueueDisposition,
    expectedHeldQueueItemIds: payload.expectedHeldQueueItemIds,
    inputId: envelope.commandId,
    objective,
    intent: submissionIntent({ requestedDelivery: "startNow", text: objective }),
  });
  return undefined;
}

export async function applyGoalCommand(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  params: {
    displayText?: string;
    heldQueueDisposition?: "clearQueueAndSend" | "keepQueueAndSend";
    expectedHeldQueueItemIds?: readonly string[];
    inputId: string;
    objective: string;
    foregroundPromotionLeaseId?: string;
    intent?: SteerTurnOptions["intent"];
  },
): Promise<void> {
  // A goal write immediately continues in the background; model admission must precede the
  // held-queue verdict and setTarget so the goal never changes just to be rejected after.
  rejectUnavailableModel(
    record,
    params.intent?.modelSelection ?? record.app.runtime?.getSessionModelSelection?.(),
  );
  // The held-choice verdict (as in sendText; sendGoalCommand).
  await applyHeldQueueDisposition(
    host,
    record,
    params.heldQueueDisposition,
    params.expectedHeldQueueItemIds,
  );
  const replacesExistingGoal = Boolean(await record.app.readTarget());
  // The goal submission already froze execution state; close the explicitly cancelled Plan first -- never block the continuation on stale Runtime state.
  if (params.intent?.planEnabled !== undefined) {
    if (params.intent.planEnabled)
      throw new V4GoalCompactRejectedError(
        "guard.planGoalMutuallyExclusive",
        "Plan and Goal cannot be active at the same time.",
      );
    await record.app.runtime.setExecutionState(
      { mode: params.intent.mode, planEnabled: false },
      record.traceContext,
    );
  }
  await record.app.setTarget({
    ...(params.displayText ? { displayText: params.displayText } : {}),
    objective: params.objective,
    status: "active",
    ...(params.intent ? { intent: params.intent } : {}),
  });
  await continueGoalAfterChange(host, record, {
    foregroundPromotionLeaseId: params.foregroundPromotionLeaseId,
    inputId: params.inputId,
    intent: params.intent,
    reason: replacesExistingGoal ? "goal_replaced" : "goal_set",
  });
}

export function parseGoalObjectiveFromCommandText(text: string): string {
  const trimmed = text.trim();
  const match = /^\/(?:goal|target)(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!match) return trimmed;
  const args = match[1]?.trim() ?? "";
  return args.replace(/^replace\s+/i, "").trim();
}

function goalCommandQueueText(displayText: string | undefined, objective: string): string {
  const trimmed = displayText?.trim();
  return trimmed ? trimmed : `/goal ${objective}`;
}

/**
 * pauseGoal: standalone target control, not the generic stop's queue hold/disposition.
 * Legacy v4 had stop only: no active controller meant no pause, and the UI could not
 * express "pause goal" vs "end this round". Settle the target's active run first, then stop the current goal work.
 */
async function pauseGoal(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const record = requireRecord(host, envelope.sessionId);
  const target = await record.app.readTarget();
  if (!target || target.status !== "active") {
    return undefined;
  }

  const activeController = record.activeAbortController;
  const paused = await record.app.updateTargetStatus("paused");
  if (!paused) return undefined;

  activeController?.abort(new Error("v4 goal paused"));
  await host.afterLegacyStateMutation?.(record, "goal_paused");
  return undefined;
}

/**
 * resumeGoal: paused -> active (the inverse of stopPausesActiveGoalTarget).
 * No target -> idempotent success (legacy returned "No goal to resume.", unchanged, no throw).
 */
async function resumeGoal(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const record = requireRecord(host, envelope.sessionId);
  if (record.activeAbortController) {
    // As in sendGoalCommand: resume is a non-pause legacy goalSession action; reject while running.
    throw new V4GoalCompactRejectedError(
      "activeTurn",
      "Cannot manage goals while a prompt is running",
    );
  }
  // Skipping only the continuation would leave an active Goal + Plan; check before restoring, never write then reject.
  const planEnabled = record.app.runtime?.getPlanEnabled?.() ?? record.app.getMode?.() === "plan";
  if (planEnabled && (await record.app.readTarget())) {
    throw new V4GoalCompactRejectedError(
      "guard.planGoalMutuallyExclusive",
      "Plan and Goal cannot be active at the same time.",
    );
  }
  // 恢复目标后会用会话常驻模型续跑；同样先于状态写入做模型准入。
  rejectUnavailableModel(record, record.app.runtime?.getSessionModelSelection?.());
  const target = await record.app.updateTargetStatus("active");
  if (!target) {
    host.logger?.info?.("v4 resumeGoal without target, noop", {
      commandId: envelope.commandId,
      sessionId: record.app.sessionId,
    });
    return undefined;
  }
  await continueGoalAfterChange(host, record, {
    inputId: envelope.commandId,
    reason: "goal_resumed",
  });
  return undefined;
}

/** goal/compact 组内统一的模型准入拒绝；判定本体在 prompt-turn 的模型准入，与 sendText 完全一致。 */
function rejectUnavailableModel(
  record: V4SessionRecordView,
  selection: Parameters<typeof resolveModelUnavailableMessage>[1],
): void {
  const message = resolveModelUnavailableMessage(record, selection);
  if (message) throw new V4GoalCompactRejectedError(MODEL_UNAVAILABLE_REASON_CODE, message);
}

/**
 * The post-goal-change continuation (legacy continueGoalAfterChange; shared by set/resume):
 * no continuation in plan mode or with an active turn (persist the goal; the user drives later);
 * otherwise lock -> background continueActiveTarget. Model admission already happened before
 * the goal was written.
 */
async function continueGoalAfterChange(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  params: {
    foregroundPromotionLeaseId?: string;
    inputId: string;
    intent?: SteerTurnOptions["intent"];
    reason: string;
  },
): Promise<void> {
  const isPlanMode = record.app.runtime?.getPlanEnabled?.() ?? record.app.getMode?.() === "plan";
  // continueActiveTarget is a required App capability; continuation depends only on the mode and any active turn.
  const canContinue = !isPlanMode && !record.activeAbortController;
  if (canContinue) {
    const abortController = new AbortController();
    record.activeAbortController = abortController;
    void runWithSessionResidencyFinalization(record, () =>
      runGoalContinuationInBackground(host, record, {
        abortController,
        foregroundPromotionLeaseId: params.foregroundPromotionLeaseId,
        inputId: params.inputId,
        intent: params.intent,
      }),
    ).catch(() => {
      // Background goal-continuation failures degrade through the event stream; this backstop prevents unhandled rejections.
    });
  }
  // The legacy path fired afterStateMutation(goal_set/goal_replaced/goal_resumed) right after the continuation started
  // -> the hook equivalent; the v4 projection closes naturally via TargetChanged.
  await host.afterLegacyStateMutation?.(record, params.reason);
}

async function runGoalContinuationInBackground(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  params: {
    abortController: AbortController;
    foregroundPromotionLeaseId?: string;
    inputId: string;
    intent?: SteerTurnOptions["intent"];
  },
): Promise<void> {
  let mutationReason = "goal_continuation_completed";
  try {
    await record.app.continueActiveTarget?.({
      abortSignal: params.abortController.signal,
      inputId: params.inputId,
      intent: params.intent,
      queryId: params.inputId as SubmitPromptOptions["queryId"],
    });
  } catch {
    mutationReason = "goal_continuation_failed";
  } finally {
    if (params.foregroundPromotionLeaseId) {
      record.app.runtime.releaseForegroundPromotionLease(params.foregroundPromotionLeaseId);
    }
    if (record.activeAbortController === params.abortController) {
      // Release the active lock as soon as the continuation ends; the broadcast is a follow-up --
      // holding it would misread a consecutive /goal as already-active.
      record.activeAbortController = undefined;
    }
  }
  await host.afterLegacyStateMutation?.(record, mutationReason);
}

/** sendMissionCommand: session-scoped Mission continuation switch (on/off) for the task-list-driven autonomy layer. */
async function sendMissionCommand(
  host: V4CommandCoreHost,
  envelope: CommandEnvelope,
): Promise<CommandResult | undefined> {
  const payload = envelope.payload as CommandPayloadMap["sendMissionCommand"];
  const record = requireRecord(host, envelope.sessionId);
  record.app.runtime?.setMissionContinuationSessionMode?.({ enabled: payload.enabled });
  host.logger?.info?.("v4 mission continuation session mode set", {
    sessionId: record.app.sessionId,
    enabled: payload.enabled,
  });
  return undefined;
}

export const goalCompactHandlers = {
  compact,
  pauseGoal,
  resumeGoal,
  sendGoalCommand,
  sendMissionCommand,
};
