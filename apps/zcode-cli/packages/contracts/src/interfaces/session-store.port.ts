// Session Store Port: a stable storage boundary for session inputs, messages, and projections.
// ============================================================

import type {
  MessageId,
  PartId,
  ProjectId,
  SessionId,
  ToolCallId,
  TraceId,
  TurnId,
  WorkspaceId,
} from "./shared.js";
import type {
  CompactBoundaryPayload,
  CompactPhase,
  CompactReason,
  CompactTimelineDisplay,
  CompactTimelineStatus,
  CompactTrigger,
} from "../compact/index.js";
import {
  isBlockIndex,
  type ModelId,
  type ModelProviderId,
  type ModelSelection,
  type ModelToolSideEffectScope,
} from "../model/index.js";
import type { TodoItem } from "../tools/todo.js";
import type { SessionGoal, GoalStatus } from "../tools/target.js";
import type { PermissionRuleset } from "./permission.port.js";
import type { CollaborationMode } from "./session.port.js";
import type { EnvInfo } from "./context-source.port.js";

export const SESSION_TASK_TYPES = [
  "interactive",
  "fork",
  "selection_side_chat",
  "workflow_parent",
  "workflow_child",
  "subagent_child",
  "nested_workflow_child",
] as const;
export type SessionTaskType = (typeof SESSION_TASK_TYPES)[number];

export const SESSION_TITLE_SOURCES = ["default", "first_input", "generated", "custom"] as const;
export type SessionTitleSource = (typeof SESSION_TITLE_SOURCES)[number];

export type SessionLastOutcome = "completed" | "error" | "interrupted";

export const MESSAGE_VISIBILITIES = ["user-visible", "model-only"] as const;
export type MessageVisibility = (typeof MESSAGE_VISIBILITIES)[number];

export const SYNTHETIC_USER_MESSAGE_SOURCES = [
  "agent_listing_delta",
  "background_task",
  "fork",
  "goal_state_change",
  "goal-continuation",
  "mission-continuation",
  "plugin_reference",
  "bot_topic_context",
  "rewind",
  "selection_side_chat",
  "subagent",
  "subagent_message",
  "todo_reminder",
  // Source of the user message recorded when the hub directly launches a saved workflow.
  // Synthetic (the GUI renders a launch card from metadata, not text), yet semantically a real user action:
  // origin=real_user, kind=user_prompt - a tier above the other "runtime-injected notice" sources.
  "workflow_launch",
  "shared_context",
] as const;
export type SyntheticUserMessageSource = (typeof SYNTHETIC_USER_MESSAGE_SOURCES)[number];

export type MessageSemanticsOrigin =
  | "real_user"
  | "agent_runtime"
  | "system"
  | "migration"
  | "import";

export type MessageSemanticsKind =
  | "user_prompt"
  | "slash_command"
  | "system_reminder"
  | "background_notification"
  | "subagent_notification"
  | "todo_reminder"
  | "rewind_notice"
  | "fork_notice"
  | "timeline_event"
  | "compact_summary"
  | "shared_context"
  | "assistant_response";

export interface MessageSemantics {
  origin: MessageSemanticsOrigin;
  kind: MessageSemanticsKind;
  source?: string;
  commandName?: string;
  uiVisibility: "visible" | "hidden" | "debug";
  providerVisibility: "visible" | "hidden";
  transcriptVisibility: "visible" | "hidden";
}

// v4 projection anchor vocabulary (userInput.origin).
// Coexists with, never replaces, MessageSemanticsOrigin: semantics.origin is the legacy read-side meaning;
// anchor.origin is the new protocol-row derivation basis; old values map read-only.
export const MESSAGE_ANCHOR_ORIGINS = [
  "realUser",
  "backgroundResult",
  "goalContinuation",
  "mailbox",
  "synthetic",
] as const;
export type MessageAnchorOrigin = (typeof MESSAGE_ANCHOR_ORIGINS)[number];

/**
 * The fork-point goal fact of a stable fork. undefined means old data only; new data must write none
 * or a full snapshot explicitly, so a fork never reads the parent's current goal as history.
 */
export type StableForkGoalBoundaryMetadata =
  | { kind: "none" }
  | {
      kind: "snapshot";
      target: SessionGoal;
      verificationEntryIds: string[];
    };

/**
 * v4 transcript anchors (listing): all optional,
 * evolving additively inside the message JSON blob; history left empty, read side degrades tolerantly.
 * sourceCommandId is the command-idempotent transcript dedup key,
 * written once the v4 command inbox paves the way (wiring).
 */
export interface MessageProjectionAnchor {
  turnId?: TurnId;
  origin?: MessageAnchorOrigin;
  sourceCommandId?: string;
  /** History turns where the final assistant solidified the current query; for exact cold-hydration recovery. */
  historyRoundCount?: number;
  /** Stable-fork fixed boundary for new data; absent on history, lazily backfilled by the unique resolver when unambiguous. */
  productTurnId?: string;
  orderedMessageIds?: MessageId[];
  boundaryMessageId?: MessageId;
  goalBoundary?: StableForkGoalBoundaryMetadata;
}

export interface SessionInfo {
  id: SessionId;
  projectID: ProjectId;
  workspaceID?: WorkspaceId;
  parentID?: SessionId;
  traceID?: TraceId;
  taskType: SessionTaskType;
  slug: string;
  directory: string;
  path?: string;
  title: string;
  titleSource?: SessionTitleSource;
  titleMessageID?: MessageId;
  version: string;
  lastOutcome?: SessionLastOutcome;
  shareURL?: string;
  summaryAdditions?: number;
  summaryDeletions?: number;
  summaryFiles?: number;
  summaryDiffs?: FileDiff[];
  revert?: SessionRevert;
  permission?: PermissionRuleset;
  time: {
    created: number;
    updated: number;
    titleUpdated?: number;
    compacting?: number;
    deleted?: number;
  };
}

export interface CreateSessionInput {
  id: SessionId;
  projectID: ProjectId;
  workspaceID?: WorkspaceId;
  parentID?: SessionId;
  traceID?: TraceId;
  taskType?: SessionTaskType;
  slug: string;
  directory: string;
  path?: string;
  title: string;
  titleSource?: SessionTitleSource;
  titleMessageID?: MessageId;
  version: string;
  shareURL?: string;
  permission?: PermissionRuleset;
  time?: {
    created?: number;
    updated?: number;
  };
}

/** The target product turn segment fixed by the V4 stable-fork resolver. */
export interface StableForkTargetMetadata {
  productTurnId: string;
  transcriptTurnId: string;
  orderedMessageIds: string[];
  boundaryMessageId: string;
}

/** Command-idempotence fact persisted in the same transaction as the child session. */
export interface ForkChildSessionMetadata {
  parentSessionId: string;
  sourceCommandId: string;
  forkTarget: StableForkTargetMetadata;
}

export type ForkCommandResult =
  | { type: "forkAssistant"; sessionId: string }
  | { type: "createSelectionSideSession"; sessionId: string }
  | { type: "editUserQuery"; disposition: "fork"; sessionId: string };

/**
 * Planning input for an in-database fork. messages exists only to pick boundaries and rewrite
 * references: bodies, file URLs, and tool input/output payloads are stripped and must not be used
 * for display or model requests. Hidden system reminders keep the text that selection needs.
 * build must be synchronous and I/O-free; the returned copySources point into this snapshot and
 * source records stay untouched until commit.
 */
export interface ForkFromSourceInput {
  sessionID: SessionId;
  build(source: { session: SessionInfo; messages: MessageWithParts[] }): ForkCommitBundle;
}

/**
 * The sole atomic commit payload of a conversation fork. core remaps in memory; the adapter makes no business calls,
 * only guarantees child/copy/goal/entries/input/parent command fact all-or-nothing.
 */
export interface ForkCommitBundle {
  child: CreateSessionInput;
  messages: MessageWithParts[];
  entries: SessionEntryInfo[];
  /** Storage copy provenance (target ID -> parent record ID); serves database copy/legacy-field retention, never feeds model selection. */
  copySources?: { messages: Record<string, string>; parts: Record<string, string> };
  goal?: { source: SessionGoal; status: GoalStatus };
  initialInput?: {
    id: string;
    sessionID: SessionId;
    kind: string;
    delivery: SessionInputDelivery;
    payload: { text: string; [key: string]: unknown };
  };
  commandFact: {
    parentSessionId: string;
    sourceCommandId: string;
    ack: {
      commandId: string;
      status: "accepted";
      revisionAtDecision: number;
      result: ForkCommandResult;
    };
    metadata: Record<string, unknown>;
  };
}

/**
 * 同一 session 的多条消息及其 part 按顺序写入，全有或全无。
 * 用于 compaction 的请求前公告、summary 与附件，以及空闲整批通知（一条消息多个文本 part）。
 */
export interface MessageCommitBundle {
  sessionID: SessionId;
  messages: MessageWithParts[];
}

export interface UpdateSessionInput {
  id: SessionId;
  lastOutcome?: SessionLastOutcome;
  directory?: string;
  path?: string | null;
  timeUpdated?: number;
  title?: string;
  titleSource?: SessionTitleSource;
  titleMessageID?: MessageId | null;
  expectedTitleSources?: readonly SessionTitleSource[];
  shareURL?: string | null;
  summary?: {
    additions?: number;
    deletions?: number;
    files?: number;
    diffs?: FileDiff[];
  } | null;
  revert?: SessionRevert | null;
  permission?: PermissionRuleset | null;
  timeCompacting?: number | null;
}

export interface FileDiff {
  path: string;
  additions: number;
  deletions: number;
  oldPath?: string;
  newPath?: string;
}

export interface SessionRevert {
  messageID: MessageId;
  partID?: PartId;
  snapshot?: string;
  diff?: string;
  kind?: "conversation_rewind";
  scope?: "conversation" | "workspace" | "both";
  targetMessageID?: MessageId;
  createdMessageID?: MessageId;
  keptMessageIDs?: MessageId[];
  /**
   * Cut cursor of the append-only conversation branch: the last persisted message before this rewind commits.
   * active branch = keptMessageIDs + messages appended after it. Legacy createdMessageID is compatibility only.
   */
  branchCutAfterMessageID?: MessageId;
  /** Monotonic per destructive conversation rewind; isolates old branches' async results. */
  branchGeneration?: number;
}

export interface ListSessionsInput {
  projectID?: ProjectId;
  /** undefined = no identity filter; null = local/legacy empty identity only; string = exact workspace identity. */
  workspaceID?: WorkspaceId | null;
  directory?: string;
  path?: string;
  roots?: boolean;
  taskTypes?: SessionTaskType[];
  limit?: number;
}

export interface ClaimLegacySessionWorkspaceInput {
  sessionIDs: SessionId[];
  directory: string;
  workspaceID: WorkspaceId;
}

export interface RepairLegacyRemoteSessionWorkspaceInput {
  sessionID: SessionId;
  projectID: ProjectId;
  legacyWorkspaceDirectory: string;
  workspaceID: WorkspaceId;
  workspacePath: string;
}

export interface RepairRemoteSessionPathsInput {
  sessionID: SessionId;
  workspaceID: WorkspaceId;
  expectedDirectory: string;
  expectedPath: string | null;
  directory: string;
  path: string | null;
  timeUpdated: number;
}

export type OutputFormat =
  | { type: "text" }
  | { type: "json_schema"; schema: Record<string, unknown>; retryCount?: number };

export interface MessageSummary {
  title?: string;
  body?: string;
  diffs: FileDiff[];
}

export interface MessageContextSnapshot {
  envInfo?: EnvInfo;
}

export interface UserMessageInfo {
  id: MessageId;
  sessionID: SessionId;
  role: "user";
  time: {
    created: number;
  };
  format?: OutputFormat;
  summary?: MessageSummary;
  agent: string;
  /** Synthetic messages of unbound sessions and old messages lacking model info fake no request origin. */
  modelSelection?: ModelSelection;
  system?: string;
  tools?: Record<string, boolean>;
  contextSnapshot?: MessageContextSnapshot;
  synthetic?: boolean;
  source?: SyntheticUserMessageSource;
  visibility?: MessageVisibility;
  semantics?: MessageSemantics;
  anchor?: MessageProjectionAnchor;
  metadata?: Record<string, unknown>;
}

export interface AssistantErrorInfo {
  name: string;
  data?: Record<string, unknown>;
}

export interface TokenUsageInfo {
  total?: number;
  input: number;
  output: number;
  reasoning: number;
  cache: {
    read: number;
    write: number;
  };
}

export interface AssistantMessageInfo {
  id: MessageId;
  sessionID: SessionId;
  role: "assistant";
  time: {
    created: number;
    completed?: number;
  };
  error?: AssistantErrorInfo;
  parentID: MessageId;
  /** True model output carries the origin; synthetics of history recovery may lack an execution model. */
  modelId?: ModelId;
  providerId?: ModelProviderId;
  mode: string;
  /** Plan state for this output; old records interpret by the legacy mode, never backfilled. */
  planEnabled?: boolean;
  agent: string;
  path: {
    cwd: string;
    root: string;
  };
  summary?: boolean;
  cost: number;
  tokens: TokenUsageInfo;
  structured?: unknown;
  reasoningLevel?: string;
  finish?: string;
  semantics?: MessageSemantics;
  anchor?: MessageProjectionAnchor;
  /** Attached domain semantics (forkOrigin provenance of fork copies, etc). */
  metadata?: Record<string, unknown>;
}

export type MessageInfo = UserMessageInfo | AssistantMessageInfo;

export interface TextPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "text";
  text: string;
  synthetic?: boolean;
  ignored?: boolean;
  /** assistant 块到达序号，见 docs/design/v2/model/assistant-block-order.md；旧记录缺失。 */
  blockIndex?: number;
  time?: {
    start: number;
    end?: number;
  };
  metadata?: Record<string, unknown>;
}

export interface ReasoningPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "reasoning";
  text: string;
  /** assistant 块到达序号；不放进 metadata，因为 metadata 会原样变成 providerOptions。 */
  blockIndex?: number;
  metadata?: Record<string, unknown>;
  time: {
    start: number;
    end?: number;
  };
}

export type FilePartSource =
  | {
      type: "file";
      path: string;
      text: { value: string; start: number; end: number };
    }
  | {
      type: "symbol";
      path: string;
      range: unknown;
      name: string;
      kind: number;
      text: { value: string; start: number; end: number };
    }
  | {
      type: "resource";
      clientName: string;
      uri: string;
      text: { value: string; start: number; end: number };
    };

export interface AttachmentStorageMetadata {
  sizeBytes?: number;
  sha256?: string;
  image?: {
    maxDimension?: number;
    originalWidth?: number;
    originalHeight?: number;
    width?: number;
    height?: number;
    resized?: boolean;
    transformedSizeBytes?: number;
  };
  storageKind?: "inline" | "artifact" | "local_ref" | "remote_ref" | "metadata_only";
  artifactUri?: string;
  originalUrl?: string;
  /** 路径引用首次发送的完整说明；恢复时原样复用，不能用文件内容 preview 代替。 */
  pathReferenceText?: string;
  recoverability?: "provider_ready" | "rebuildable" | "preview_only" | "metadata_only" | "missing";
  preview?: {
    text?: string;
    truncated?: boolean;
    originalBytes?: number;
    startLine?: number;
    totalLines?: number;
    truncatedByTokenCap?: boolean;
    partialViewNotice?: string;
  };
  errorCode?: string;
}

export interface FilePart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "file";
  mime: string;
  filename?: string;
  url: string;
  source?: FilePartSource;
  metadata?: AttachmentStorageMetadata;
}

export interface AgentPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "agent";
  name: string;
  source?: {
    value: string;
    start: number;
    end: number;
  };
}

export interface CompactionPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "compaction";
  auto: boolean;
  trigger?: CompactTrigger;
  phase?: CompactPhase;
  compactReason?: CompactReason;
  overflow?: boolean;
  tail_start_id?: MessageId;
  compactBoundary?: CompactBoundaryPayload;
  operationId?: string;
  timelineStatus?: CompactTimelineStatus;
  timelineDisplay?: CompactTimelineDisplay;
  timelineText?: string;
  replace?: boolean;
  reason?: string;
  boundaryId?: string;
  summaryMessageId?: MessageId;
  preCompactTokenCount?: number;
  postCompactTokenCount?: number;
  truePostCompactTokenCount?: number;
  attempt?: number;
  maxAttempts?: number;
  time?: {
    start?: number;
    end?: number;
  };
  /** 不进入 strict 的 compactBoundary 与 App 协议；旧版本按 JSON 读取时忽略。 */
  metadata?: CompactionPartMetadata;
}

export interface CompactionPartMetadata {
  /** summary 之前的请求前公告；冷恢复放回 summary 之前，切片之后的保留段时跳过。 */
  compactLeadingMessageIds?: MessageId[];
}

export type TimelinePartDisplay = "separator" | "worklog";

export type TimelinePartStatus =
  | "started"
  | "completed"
  | "failed"
  | "interrupted"
  | "cancelled"
  | string;

export interface TimelineModelSelection extends ModelSelection {
  label?: string;
}

export interface TimelinePartBase {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "timeline";
  display: TimelinePartDisplay;
  status?: TimelinePartStatus;
  anchorMessageId?: MessageId;
  anchorTurnId?: TurnId;
  /** Dedup anchor for user-command markers; auto/system markers default. */
  sourceCommandId?: string;
  /**
   * Degraded provenance of fork copies: when the anchor points at an uncopied message/parent turn,
   * the local anchor must be cleared (never places the child) and the original reference degrades to origin*, traceability only.
   */
  originAnchorMessageId?: MessageId;
  originAnchorTurnId?: TurnId;
  time?: {
    start?: number;
    end?: number;
  };
}

export interface ContextCompactionTimelinePart extends TimelinePartBase {
  timelineType: "context_compaction";
  operationId: string;
  trigger: CompactTrigger;
  phase?: CompactPhase;
  compactReason?: CompactReason;
  boundaryId?: string;
  summaryMessageId?: MessageId;
  preCompactTokenCount?: number;
  postCompactTokenCount?: number;
  truePostCompactTokenCount?: number;
  attempt?: number;
  maxAttempts?: number;
  reason?: string;
}

export interface GoalVerificationTimelinePart extends TimelinePartBase {
  timelineType: "goal_verification";
  targetId: string;
  verificationId: string;
  goalIteration?: number;
  verification?: {
    passed: boolean;
    reason: string;
    nextAction?: string | null;
  };
}

export interface SessionForkTimelinePart extends TimelinePartBase {
  timelineType: "session_fork";
  parentSessionId: SessionId;
  targetMessageId: MessageId;
  targetCheckpointId?: string;
  restoredFileCount?: number;
}

export interface ModelChangeTimelinePart extends TimelinePartBase {
  timelineType: "model_change";
  fromModel?: TimelineModelSelection;
  /** Model config may go missing after rollback-then-upgrade; never lose history content over it. */
  toModel?: TimelineModelSelection & { label: string };
}

/** 受管 worktree 的创建结果（docs/git/worktree.md §6.6.4）；由 Host 创建 worktree 后交给 CLI 落盘。 */
export interface WorktreeCreationFact {
  /** worktree 根目录。 */
  path: string;
  /** 检出的 commit。 */
  sha: string;
  /** 用户选择的起点；null = 源目录当前 HEAD。 */
  ref: string | null;
  /** git 与拷贝输出的末尾。 */
  output: string;
}

export interface WorktreeCreationTimelinePart extends TimelinePartBase {
  timelineType: "worktree_creation";
  worktreeCreation: WorktreeCreationFact;
}

export type TimelinePart =
  | ContextCompactionTimelinePart
  | GoalVerificationTimelinePart
  | SessionForkTimelinePart
  | ModelChangeTimelinePart
  | WorktreeCreationTimelinePart;

export type TimelinePartDraft = TimelinePart extends infer Part
  ? Part extends TimelinePart
    ? Omit<Part, "id" | "messageID" | "sessionID" | "type">
    : never
  : never;

export interface SubtaskPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "subtask";
  prompt: string;
  description: string;
  agent: string;
  model?: {
    providerId: ModelProviderId;
    modelId: ModelId;
  };
  command?: string;
}

export interface RetryPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "retry";
  attempt: number;
  error: AssistantErrorInfo;
  time: {
    created: number;
  };
}

export interface StepStartPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "step-start";
  snapshot?: string;
}

export interface StepFinishPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "step-finish";
  reason: string;
  snapshot?: string;
  cost: number;
  tokens: TokenUsageInfo;
}

export interface SnapshotPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "snapshot";
  snapshot: string;
}

export interface PatchPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "patch";
  hash: string;
  files: string[];
}

export interface ToolStatePending {
  status: "pending";
  input: Record<string, unknown>;
  raw: string;
}

export interface ToolStateRunning {
  status: "running";
  input: Record<string, unknown>;
  title?: string;
  metadata?: Record<string, unknown>;
  time: {
    start: number;
  };
}

export interface ToolStateCompleted {
  status: "completed";
  input: Record<string, unknown>;
  output: string;
  title: string;
  metadata: Record<string, unknown>;
  time: {
    start: number;
    end: number;
    compacted?: number;
  };
  attachments?: FilePart[];
}

export interface ToolStateError {
  status: "error";
  input: Record<string, unknown>;
  error: string;
  metadata?: Record<string, unknown>;
  time: {
    start: number;
    end: number;
  };
}

export type ToolState = ToolStatePending | ToolStateRunning | ToolStateCompleted | ToolStateError;

export interface ToolPart {
  id: PartId;
  sessionID: SessionId;
  messageID: MessageId;
  type: "tool";
  callID: string;
  /** Declaration-order index of local tools within one assistant message; new records rewrite blockIndex, kept for legacy reads. */
  declarationIndex?: number;
  /**
   * assistant 块到达序号，与 text / reasoning part 共用；重试新建的 part 沿用同一序号。
   * 每次写入都必须带上：savePart 冲突更新整体替换 data，漏写一次这条消息就静默按旧数据排序。
   */
  blockIndex?: number;
  tool: string;
  state: ToolState;
  metadata?: Record<string, unknown>;
}

export type MessagePart =
  | TextPart
  | ReasoningPart
  | FilePart
  | AgentPart
  | CompactionPart
  | TimelinePart
  | SubtaskPart
  | RetryPart
  | StepStartPart
  | StepFinishPart
  | SnapshotPart
  | PatchPart
  | ToolPart;

/** 浏览器轮尾截图 tool part 的 `state.input.source`。它只用于展示，不是模型块，不带 blockIndex。 */
export const BROWSER_TURN_SCREENSHOT_SOURCE = "browser_turn_end" as const;

// 返回 boolean 而不是类型谓词：它只认一种 tool part，取反时不能把所有 ToolPart 都收窄掉。
// 仓库每次读取都会对所有 tool part 调用它；part data 没有 schema 校验，损坏数据可能没有 state 或 input，
// 按非截图处理，不能让一个坏 part 中断整个会话的读取。
export function isBrowserTurnScreenshotPart(part: MessagePart): boolean {
  return part.type === "tool" && part.state?.input?.source === BROWSER_TURN_SCREENSHOT_SOURCE;
}

type AssistantBlockPart = TextPart | ReasoningPart | ToolPart;

// 类型谓词只按 part 类型判断。截图也是 ToolPart，单独用 isBrowserTurnScreenshotPart 排除：
// 把截图判断放进类型谓词，false 分支会把所有 ToolPart 都收窄掉。
function isBlockTypePart(part: MessagePart): part is AssistantBlockPart {
  return part.type === "reasoning" || part.type === "text" || part.type === "tool";
}

/** 是否参与 assistant 块顺序：reasoning、text、tool，浏览器轮尾截图除外。 */
export function isAssistantBlockPart(part: MessagePart): boolean {
  return isBlockTypePart(part) && !isBrowserTurnScreenshotPart(part);
}

/** 参与 assistant 块顺序的 part，保持原顺序。 */
export function assistantBlockParts(parts: readonly MessagePart[]): AssistantBlockPart[] {
  return parts.filter(isBlockTypePart).filter((part) => !isBrowserTurnScreenshotPart(part));
}

/**
 * 有序 assistant 消息：至少有一个块 part，且所有块 part 的 blockIndex 都合法（isBlockIndex）。
 * 不满足时整条消息按旧数据处理，不存在“部分有序”。要求至少一个块 part：没有块 part 的旧消息
 * 留在旧路径，空消息的处理不变。
 * 见 apps/zcode-cli/docs/design/v2/model/assistant-block-order.md。
 */
export function hasOrderedAssistantBlocks(parts: readonly MessagePart[]): boolean {
  const blockParts = assistantBlockParts(parts);
  return blockParts.length > 0 && blockParts.every((part) => isBlockIndex(part.blockIndex));
}

export interface MessageWithParts {
  info: MessageInfo;
  parts: MessagePart[];
}

/** Single-transaction share-import payload: new session, sole model-only context, and provenance, all-or-nothing. */
export interface SharedContextImportCommitBundle {
  session: CreateSessionInput;
  contextMessage: MessageWithParts;
  provenance: SessionEntryInfo;
}

export type SharedContextImportStatus = "pending" | "reserved" | "attached" | "discarded";

export interface SharedContextImportTransition {
  sessionID: SessionId;
  contextId: string;
  expectedStatus: SharedContextImportStatus | readonly SharedContextImportStatus[];
  status: SharedContextImportStatus;
  /** queue/input identity or accepted user message identity for audit/recovery. */
  sourceId?: string;
}

export const SESSION_ENTRY_TARGET_COMPLETION_VERIFICATION =
  "target_completion_verification" as const;
export const SESSION_ENTRY_MODEL_SELECTION = "runtime/model_selection" as const;
export const SESSION_ENTRY_EXECUTION_STATE = "runtime/execution_state" as const;
export const SESSION_ENTRY_USER_INPUT_AUTO_RESOLUTION =
  "runtime/user_input_auto_resolution" as const;
export const SESSION_ENTRY_WORKSPACE_CHECKPOINT = "runtime/workspace_checkpoint" as const;
export const SESSION_ENTRY_WORKSPACE_FILE_REWIND = "runtime/workspace_file_rewind" as const;
/** Dynamic-workflow tool surface activated in this session (docs/dynamic-workflow/launch.md "On demand: activation"). */
export const SESSION_ENTRY_DYNAMIC_WORKFLOW_ACTIVATION =
  "runtime/dynamic_workflow_activation" as const;
/** 本会话用过的能力标签（docs/design/v2/model/session-features-header.md）。 */
export const SESSION_ENTRY_SESSION_FEATURES = "runtime/session_features" as const;
/** 主会话发出的 system 与它对应的模型；不含工具定义（docs/design/v2/loop/prompt-snapshot.md）。 */
export const SESSION_ENTRY_PROMPT_SNAPSHOT = "runtime/prompt_snapshot" as const;

export const SESSION_ENTRY_TYPES = [
  SESSION_ENTRY_TARGET_COMPLETION_VERIFICATION,
  SESSION_ENTRY_MODEL_SELECTION,
  SESSION_ENTRY_EXECUTION_STATE,
  SESSION_ENTRY_USER_INPUT_AUTO_RESOLUTION,
  SESSION_ENTRY_WORKSPACE_CHECKPOINT,
  SESSION_ENTRY_WORKSPACE_FILE_REWIND,
  SESSION_ENTRY_DYNAMIC_WORKFLOW_ACTIVATION,
  SESSION_ENTRY_SESSION_FEATURES,
  SESSION_ENTRY_PROMPT_SNAPSHOT,
] as const;

export type SessionEntryType = (typeof SESSION_ENTRY_TYPES)[number];

export interface SessionEntryInfo {
  id: string;
  sessionID: SessionId;
  type: SessionEntryType | string;
  // A session entry carries user/tool activity and the session-local config snapshot alike.
  // Config restore/switch updates only the entry's own version; never disguises task activity time as "just now".
  touchSession?: boolean;
  time: {
    created: number;
    updated: number;
  };
  /**
   * Logical payload, not the database JSON. runtime/model_selection read/write as the public
   * ModelSelection (null when unset); the SQLite adapter owns the modelSelection wrapping;
   * legacy flat fields are one-shot migration/rollback only, never exposed to consumers nor copied into fork children.
   */
  data: unknown;
}

// -- session_input ledger --
// Durable input lifecycle: admitted (accepted, queued/awaiting injection) -> promoted (consumed into a
// transcript user message, same transaction as message persistence) / cancelled (user removes a queue item) /
// discarded (session_resumed = restart keeps no queue; user_cleared = heldQueue cleared and sent) /
// failed (accepted but the runtime failed to start; terminal state kept, never rewritten to discarded on restart).
// id = input/command id (exists from admission); promoted_message_id is a nullable FK -
// the messageId only exists at drain. startNow also passes durable admission: even if the CLI dies between ACK and
// atomic user-message promotion, recovery can mark the input discarded explicitly.
export type SessionInputDelivery = "startNow" | "guide" | "queue";

export type SessionInputStatus = "admitted" | "promoted" | "cancelled" | "discarded" | "failed";

export interface SessionInputRecord {
  id: string;
  sessionID: SessionId;
  kind: string;
  delivery: SessionInputDelivery;
  payload: { text: string; [key: string]: unknown };
  /** session 内从 0 开始单调分配；取消、晋升和同 ID 重入不重置。 */
  admittedSequence: number;
  promotedSequence?: number;
  promotedMessageID?: MessageId;
  status: SessionInputStatus;
  statusReason?: string;
  time: { created: number; updated: number };
}

export type UsageQuerySource =
  | "main_turn"
  | "compact"
  | "session_title"
  | "goal_completion_verification"
  | "subagent"
  | "workflow_child"
  | "unknown";

export type UsageStatus = "running" | "completed" | "error" | "cancelled";

export interface ModelUsageRecord {
  id: string;
  logicalRequestId: string;
  attemptIndex?: number;
  sessionID: SessionId;
  turnID?: TurnId;
  traceID?: TraceId;
  spanID?: string;
  assistantMessageID?: MessageId;
  parentUserMessageID?: MessageId;
  querySource: UsageQuerySource | string;
  providerId: ModelProviderId | string;
  modelId: ModelId | string;
  reasoningLevel?: string;
  agent?: string;
  mode?: string;
  taskType?: SessionTaskType;
  status: UsageStatus;
  startedAt: number;
  firstTokenAt?: number;
  completedAt?: number;
  durationMs?: number;
  timeToFirstTokenMs?: number;
  finishReason?: string;
  toolCallCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  providerTotalTokens?: number;
  computedTotalTokens?: number;
  retryCount?: number;
  retryable?: boolean;
  cancelledByUser?: boolean;
  contextExceeded?: boolean;
  errorType?: string;
  errorCode?: string;
  errorMessage?: string;
  rawUsage?: unknown;
  providerMetadata?: unknown;
}

export interface TurnUsageRecord {
  sessionID: SessionId;
  turnID: TurnId;
  traceID?: TraceId;
  userMessageID?: MessageId;
  status: UsageStatus;
  startedAt: number;
  firstModelStartAt?: number;
  firstTokenAt?: number;
  completedAt?: number;
  durationMs?: number;
  timeToFirstTokenMs?: number;
  modelRequestCount?: number;
  modelRetryCount?: number;
  toolCallCount?: number;
  toolErrorCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  computedTotalTokens?: number;
  retryable?: boolean;
  cancelledByUser?: boolean;
  contextExceeded?: boolean;
  errorType?: string;
  errorCode?: string;
}

export interface ToolUsageRecord {
  id: string;
  sessionID: SessionId;
  turnID?: TurnId;
  traceID?: TraceId;
  toolCallID: ToolCallId | string;
  toolName: string;
  sideEffectScope?: ModelToolSideEffectScope | string;
  readOnly?: boolean;
  destructive?: boolean;
  approvalStatus?: "none" | "requested" | "allowed" | "denied";
  status: UsageStatus;
  startedAt: number;
  firstOutputAt?: number;
  completedAt?: number;
  durationMs?: number;
  timeToFirstOutputMs?: number;
  exitCode?: number;
  outputBytes?: number;
  stdoutBytes?: number;
  stderrBytes?: number;
  truncated?: boolean;
  retryCount?: number;
  retryable?: boolean;
  cancelledByUser?: boolean;
  errorType?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface AppUsageQueryInput {
  /** Lower bound of (since, until] (unix ms). */
  since: number;
  /** Upper bound (unix ms), usually now. */
  until: number;
  /** Fixed offset of the caller's timezone vs UTC (ms), for local-day bucketing. */
  tzOffsetMs: number;
}

export interface AppUsageTotalsRow {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  modelRequestCount: number;
  modelErrorCount: number;
  avgTimeToFirstTokenMs: number | null;
}

export interface AppUsageTurnTotalsRow {
  totalSessions: number;
  totalTurns: number;
  avgTurnDurationMs: number | null;
  longestSessionMs: number;
}

export interface AppUsageToolTotalsRow {
  toolCallCount: number;
  toolErrorCount: number;
}

export interface AppUsageModelRow {
  modelId: string | null;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  requestCount: number;
}

export interface AppUsageToolRow {
  toolName: string;
  callCount: number;
  errorCount: number;
  avgDurationMs: number | null;
}

export interface AppUsageDayRow {
  dayIndex: number;
  totalTokens: number;
  turnCount: number;
  toolCallCount: number;
}

export interface AppUsageDayModelRow {
  dayIndex: number;
  modelId: string | null;
  totalTokens: number;
}

export interface AppUsageQueryResult {
  totals: AppUsageTotalsRow;
  turnTotals: AppUsageTurnTotalsRow;
  toolTotals: AppUsageToolTotalsRow;
  models: AppUsageModelRow[];
  tools: AppUsageToolRow[];
  days: AppUsageDayRow[];
  dayModels: AppUsageDayModelRow[];
}

export interface TaskUsageQueryInput {
  sessionID: SessionId;
}

export interface TaskUsageQueryResult {
  sessionID: SessionId;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  modelRequestCount: number;
  modelErrorCount: number;
  inputBaselineBySource: Record<string, number>;
}

export interface UsageStorePort {
  recordModelUsage(input: ModelUsageRecord): Promise<void>;
  upsertTurnUsage(input: TurnUsageRecord): Promise<void>;
  upsertToolUsage(input: ToolUsageRecord): Promise<void>;
  queryAppUsage(input: AppUsageQueryInput): Promise<AppUsageQueryResult>;
  queryTaskUsage(input: TaskUsageQueryInput): Promise<TaskUsageQueryResult>;
}

export interface LocalSettingStorePort {
  getProjectPermissionMode(
    projectID: ProjectId,
  ): CollaborationMode | null | Promise<CollaborationMode | null>;
  saveProjectPermissionMode(input: {
    mode: CollaborationMode;
    projectID: ProjectId;
  }): CollaborationMode | Promise<CollaborationMode>;
}

/** 永久删除只保留身份与附件引用元数据，不备份会话正文。 */
export interface SessionDeletionReference {
  sessionId: SessionId;
  artifactId: string;
  referrers: Array<{ sessionId: SessionId; title: string }>;
}
export interface SessionDeletionSnapshot {
  workspacePath?: string;
  workspaceIdentity?: string;
  revision: string;
  sessionIds: SessionId[];
  forks: Array<{ sessionId: SessionId; title: string }>;
  references: SessionDeletionReference[];
  foreignRuntime: boolean;
  localRuntimeIds: SessionId[];
  pendingWork: boolean;
  deleting: boolean;
  completed: boolean;
}
/**
 * scanArtifactReferences=false：调用方已确认 owned tree 没有 artifact 文件，跳过引用扫描
 * （删除凭据仍有保留附件时照样扫描）。缺省为 true。预检、执行与写锁内复检必须传同一判定。
 */
export interface SessionDeletionInspectOptions {
  scanArtifactReferences?: boolean;
}

export interface SessionStorePort {
  inspectSessionDeletion?(
    sessionID: SessionId,
    options?: SessionDeletionInspectOptions,
  ): Promise<SessionDeletionSnapshot>;
  /** 一批根共用一次扫描；结果按入参顺序，与逐个 inspectSessionDeletion 一致。 */
  inspectSessionDeletions?(
    targets: ReadonlyArray<{ sessionId: SessionId } & SessionDeletionInspectOptions>,
  ): Promise<SessionDeletionSnapshot[]>;
  beginSessionDeletion?(
    sessionID: SessionId,
    revision: string,
    operationId: string,
    retained: Array<{ sessionId: SessionId; artifactId: string }>,
    options?: SessionDeletionInspectOptions,
  ): Promise<void>;
  completeSessionDeletion?(sessionID: SessionId): Promise<void>;
  registerSessionRuntime?(sessionID: SessionId): Promise<void>;
  unregisterSessionRuntime?(sessionID: SessionId): Promise<void>;
  assertSessionNotDeleting?(sessionID: SessionId): Promise<void>;
  createSession(input: CreateSessionInput): Promise<SessionInfo>;
  /** Legacy primitive; V4 stable/compact-edit forks must not call it - always commitForkBundle. */
  createForkedSessionWithMetadata?(
    input: CreateSessionInput,
    metadata: ForkChildSessionMetadata,
  ): Promise<SessionInfo>;
  /** Sole transactional entry for V4 stable/compact-edit forks; legacy workspace forks do not call it. */
  commitForkBundle?(bundle: ForkCommitBundle): Promise<SessionInfo>;
  /** 在同一写事务内读取轻量快照、同步规划、批量复制并提交 fork。 */
  commitForkFromSource?(input: ForkFromSourceInput): Promise<SessionInfo>;
  commitSharedContextImportBundle?(bundle: SharedContextImportCommitBundle): Promise<SessionInfo>;
  /** 一组消息的唯一事务入口；未实现时调用方逐条写入。 */
  commitMessageBundle?(bundle: MessageCommitBundle): Promise<void>;
  transitionSharedContextImport?(input: SharedContextImportTransition): Promise<boolean>;
  updateSession(input: UpdateSessionInput): Promise<SessionInfo>;
  /** 只写一次删除时间；正文保留，普通列表永不返回软删除行。 */
  softDeleteSession?(sessionID: SessionId, timeDeleted?: number): Promise<void>;
  /** 每个根会话 → 根自身与附属后代（subagent / workflow / 侧边问答，不含 fork）；根不存在为空数组。 */
  listOwnedSessionTrees?(sessionIDs: SessionId[]): Promise<Map<SessionId, SessionId[]>>;
  /** 每个目标会话 → part 中仍引用其附件（`zcode-artifact://<目标>/…`）的其他未删除会话；无引用的目标不出现。 */
  listArtifactReferrers?(sessionIDs: SessionId[]): Promise<Map<SessionId, SessionId[]>>;
  /** 彻底删除会话及附属后代的全部行；只用于用户确认的「删除数据」，已不存在的会话是空操作。 */
  purgeSessions?(sessionIDs: SessionId[]): Promise<void>;
  getSession(sessionID: SessionId): Promise<SessionInfo | null>;
  listSessions(input?: ListSessionsInput): Promise<SessionInfo[]>;
  /**
   * Backfill workspace identity for old remote sessions from the host task-index allowlist.
   * Must validate id, directory, and workspace_id is null together; never overwrite an existing identity.
   */
  claimLegacySessionWorkspace?(input: ClaimLegacySessionWorkspaceInput): Promise<number>;
  /**
   * Repair the historical sessions that wrote remote identity into directory/path.
   * Must validate the session id, NULL workspace_id, and an exact old-directory match; no bulk path migration.
   */
  repairLegacyRemoteSessionWorkspace?(
    input: RepairLegacyRemoteSessionWorkspaceInput,
  ): Promise<boolean>;
  /**
   * Maintenance-path self-heal CAS for sessions already carrying a remote identity.
   * May update directory, path, and monotonic time_updated only; never any other session metadata.
   */
  repairRemoteSessionPaths?(input: RepairRemoteSessionPathsInput): Promise<boolean>;
  saveMessage(input: MessageInfo, copyFrom?: { sessionID: SessionId; id: string }): Promise<void>;
  removeMessage(input: { sessionID: SessionId; messageID: MessageId }): Promise<void>;
  savePart(input: MessagePart, copyFrom?: { sessionID: SessionId; id: string }): Promise<void>;
  removePart(input: { sessionID: SessionId; messageID: MessageId; partID: PartId }): Promise<void>;
  messageWithParts(input: {
    sessionID: SessionId;
    messageID: MessageId;
  }): Promise<MessageWithParts | null>;
  /**
   * index 仅供索引快照派生：可清空 reasoning.text 和 tool 的 raw/output/error 正文。
   * 数量、顺序、info、input、metadata 及其它字段保持完整，供待办、用量和状态计算。
   * 缺省/full 保留全部内容；index 结果不能写回持久层或用于恢复模型上下文。
   */
  messages(input: {
    sessionID: SessionId;
    contentProfile?: "full" | "index";
  }): Promise<MessageWithParts[]>;
  saveSessionEntry?(input: SessionEntryInfo): Promise<void>;
  sessionEntries?(input: {
    sessionID: SessionId;
    type?: SessionEntryType | string;
  }): Promise<SessionEntryInfo[]>;
  // -- session_input ledger (optional methods; old hosts may skip) --
  /** admission: input accepted (queued/awaiting injection), durably recorded. Idempotent (same-id re-entry updates payload). */
  saveSessionInput?(input: {
    id: string;
    sessionID: SessionId;
    kind: string;
    delivery: SessionInputDelivery;
    payload: { text: string; [key: string]: unknown };
  }): Promise<void>;
  /** Grant full access: execution, fixed queue permissions, and idempotent receipt in one transaction; no schema migration. */
  commitPermissionFullAccess?(input: {
    sessionID: SessionId;
    queueItemIds: string[];
    execution: SessionEntryInfo;
    receipt: SessionEntryInfo;
    signal?: AbortSignal;
  }): Promise<void>;
  /** Durable atomic update for queue edit/reorder; only admitted records may change. */
  updateSessionInputs?(input: {
    sessionID: SessionId;
    updates: Array<{
      delivery?: SessionInputDelivery;
      id: string;
      intent?: import("./session.port.js").TurnInputIntentMetadata;
      text?: string;
      queuePosition?: number;
    }>;
  }): Promise<void>;
  /**
   * promotion (hard atomicity requirement): ledger set promoted + user message/parts
   * persisted in one transaction - killing the "queue consumed but no transcript user message" orphan window.
   */
  promoteSessionInput?(input: {
    id: string;
    sessionID: SessionId;
    message: MessageInfo;
    parts: MessagePart[];
  }): Promise<void>;
  /**
   * Non-atomic promotion marker: for paths where the message already persisted elsewhere (background wake's
   * synthetic notice), ledger state only. New paths prefer promoteSessionInput (atomic).
   */
  markSessionInputPromoted?(input: {
    id: string;
    sessionID: SessionId;
    promotedMessageID: MessageId;
  }): Promise<void>;
  /** Terminal close: cancelled (user_removed etc) / discarded (session_resumed / user_cleared). */
  settleSessionInput?(input: {
    id: string;
    sessionID: SessionId;
    status: "cancelled" | "discarded" | "failed";
    reason?: string;
  }): Promise<void>;
  listSessionInputs?(input: {
    sessionID: SessionId;
    status?: SessionInputStatus;
  }): Promise<SessionInputRecord[]>;
  /** global createSession.firstInput dedup: resolve the real session via queue_<sourceCommandId>. */
  getSessionInputById?(id: string): Promise<SessionInputRecord | null>;
  readTodos(input: { sessionID: SessionId }): Promise<TodoItem[]>;
  updateTodos(input: { sessionID: SessionId; todos: TodoItem[] }): Promise<void>;
  readTarget(input: { sessionID: SessionId }): Promise<SessionGoal | null>;
  setTarget(input: {
    objective: string;
    sessionID: SessionId;
    status?: GoalStatus;
    tokenBudget?: number | null;
  }): Promise<SessionGoal>;
  cloneTargetForFork?(input: {
    source: SessionGoal;
    sessionID: SessionId;
    status?: GoalStatus;
  }): Promise<SessionGoal>;
  createTarget(input: {
    objective: string;
    sessionID: SessionId;
    tokenBudget?: number | null;
  }): Promise<SessionGoal | null>;
  updateTargetStatus(input: {
    sessionID: SessionId;
    status: GoalStatus;
  }): Promise<SessionGoal | null>;
  startTargetRun?(input: {
    sessionID: SessionId;
    targetID: string;
    inputID: string;
    startedAtMs: number;
  }): Promise<SessionGoal | null>;
  heartbeatTargetRun?(input: {
    sessionID: SessionId;
    targetID: string;
    inputID: string;
    seenAtMs: number;
  }): Promise<SessionGoal | null>;
  finishTargetRun?(input: {
    sessionID: SessionId;
    targetID: string;
    inputID: string;
    endedAtMs: number;
    status?: GoalStatus;
    tokensUsedDelta?: number;
  }): Promise<SessionGoal | null>;
  recoverInterruptedTargetRun?(input: { sessionID: SessionId }): Promise<SessionGoal | null>;
  accountTargetUsage(input: {
    sessionID: SessionId;
    targetID: string;
    tokensUsedDelta?: number;
    timeUsedSecondsDelta?: number;
  }): Promise<SessionGoal | null>;
  updateTargetSummaryTitle(input: {
    sessionID: SessionId;
    targetID: string;
    summaryTitle: string;
  }): Promise<SessionGoal | null>;
  clearTarget(input: { sessionID: SessionId }): Promise<boolean>;
  getProjectPermission(projectID: ProjectId): Promise<PermissionRuleset | null>;
  saveProjectPermission(input: {
    projectID: ProjectId;
    permission: PermissionRuleset;
  }): Promise<PermissionRuleset>;
  setRevert(input: {
    sessionID: SessionId;
    revert: SessionRevert;
    summary?: { additions: number; deletions: number; files: number; diffs?: FileDiff[] };
  }): Promise<void>;
  clearRevert(sessionID: SessionId): Promise<void>;
}
