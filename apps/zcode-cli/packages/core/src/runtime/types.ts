import type { ToolSearchExecutionContext, ToolSearchMode } from "@zcode/contracts";
import type { SessionControlBinding } from "../tool/session-control/contract.js";
import type { ExecutionState, RequestVerificationReason } from "@zcode/shared";
import type { GetAgentDefinitions, LoadAgentDefinitions } from "../subagent/definitions.js";
import type { RuntimeInputPresentation, TurnExecutionModelFallbackReason } from "@zcode/contracts";
/* eslint-disable max-lines -- Runtime types concentrate core/runtime's outward-facing shapes; splitting needs a dedicated migration. */
import { PermissionService, ToolScheduler } from "./deps.js";
import type {
  JsonSchema,
  AgentExecutionTelemetryPort,
  AgentTelemetryCausation,
  BackgroundResultOriginMeta,
  ContextUsageBreakdownItem,
  CoordinatorResponsePort,
  ForkCommitBundle,
  ForkChildSessionMetadata,
  ModelRequestAuth,
  ModelRequestDependencies,
  ModelSelection,
  PluginReferenceCatalog,
  ResolvedUserInstructions,
  StableForkGoalBoundaryMetadata,
  StableForkTargetMetadata,
  WorkspaceHookBundleSnapshot,
  ProjectId,
  WorkspaceId,
  PendingTurnAttachment,
  WorktreeCreationFact,
} from "@zcode/contracts";
import type { ZCodeProviderAccountAccess } from "@zcode/shared";
import type { EffectiveModelSelectionResult } from "@zcode/shared/model-selection";
import type { RuntimeMessageEntry } from "../agent/message-history.js";
import type { ProviderToolRound } from "./provider-tool-rounds/contract.js";
import type {
  CompactPhase,
  CompactReason,
  CompactTrigger,
  CollaborationMode,
  EmbeddedSearchBackend,
  Logger,
  AttachmentStorageMetadata,
  MessageId,
  MessageVisibility,
  FilePartSource,
  ModelRequestAdmission,
  Model,
  ModelNetworkStatusEvent,
  ModelMessageContentBlock,
  ModelReasoningContentBlock,
  ModelTextContentBlock,
  ModelStreamRecoveryStatus,
  ModelToolCall,
  ModelToolContract,
  ModelUsage,
  ModelUsageSummary,
  ModelInputMessage,
  MessageWithParts,
  PendingTurnInput,
  TurnInputIntentMetadata,
  TurnSteerResult,
  PartId,
  PermissionBrokerPort,
  PermissionUpdate,
  QueryId,
  RewindScope,
  RewindStrategy,
  SessionEvent,
  SessionEventSink,
  SessionEventStorePort,
  SessionId,
  SessionTaskType,
  SessionMailboxPort,
  SessionProjection,
  SessionStorePort,
  ContextSourcePort,
  DynamicWorkflowRunPort,
  DynamicWorkflowSnippetPort,
  ModelCatalogPort,
  ExecutionPort,
  BrowserControlPort,
  ExecutionShellSelection,
  AutomationPort,
  OffPeakPort,
  TopicResourcePort,
  PluginDiscoveryPort,
  FileSystemPort,
  HttpClientPort,
  ImageProcessorPort,
  PdfDocumentPort,
  HooksRuntimeConfig,
  SkillPort,
  McpPort,
  McpConfigurationSource,
  McpServerConfig,
  McpToolCatalogPort,
  SubagentPort,
  ToolArtifactStorePort,
  ToolCallId,
  WorkflowPort,
  WorkflowEscalatePort,
  WorkflowWebSearchBudgetPort,
  WorkflowSubmitPort,
  TraceContext,
  TraceId,
  TurnId,
  CheckpointCreatedPayload,
  RewindTargetEvaluation,
  SessionHistoryHydrationResult,
  SyntheticUserMessageSource,
  HookRunner,
  ToolExecutionResult,
  ToolExecutor,
  ToolRegistry,
  ContextBuilder,
  EnvInfo,
  ProjectContext,
  UserInstructionsOptions,
  AutoCompactPolicyConfig,
  ModelAnomalyGuardConfig,
  OutputStylePromptConfig,
} from "./deps.js";
import type { AgentProfile } from "../subagent/profile.js";
import type { RuntimeTaskRegistry } from "../runtime-task/registry.js";
import type { BashTimeoutPolicy } from "../tool/bash-timeout-policy.js";
import type { PresentationSurface } from "../context/types.js";
import type { WorkspaceHookRuntimeAdmissionPort } from "../hooks/workspace-hook-runtime-admission.js";

// -----------------------------------------------
// Agent Runtime
// -----------------------------------------------

export interface AgentRuntimeConfig {
  toolSearch?: { mode?: ToolSearchMode };
  /** shared-host CUA request routing metadata; desktop is the safe default. */
  clientMode?: "desktop-continuous" | "web-remote-replayable";
  deliveryKind?: "desktop-continuous" | "web-remote-replayable";
  remoteSessionId?: string;
  bashTimeoutPolicy?: BashTimeoutPolicy;
  presentationSurface?: PresentationSurface;
  /** Execution Host's output root, independent of the working repository. */
  genUiOutputRoot?: string;
  mode?: CollaborationMode;
  planEnabled?: boolean;
  modelStreaming?: "off" | "on";
  streamingToolExecution?: "off" | "readOnly";
  /** Fixed at session creation; defaults to the shared model-context budget policy. */
  modelContextBudgetStrategy?: "legacy" | "preflight-v1";
  maxTurns?: number;
  permissionTimeoutMs?: number;
  compact?: AutoCompactPolicyConfig;
  targetCompletionVerification?: {
    enabled?: boolean;
    /**
     * Consecutive verifier failures (verifier error without a usable next action) tolerated
     * before the goal continuation loop stops. Each failure still gets one unverified
     * continuation turn so the mission keeps moving; the counter resets whenever the
     * verifier produces a healthy next action. Default 3.
     */
    maxFailureContinuations?: number;
    /**
     * Independent verifier passes required before the loop accepts goal completion.
     * Protects against a single false-positive "done" ending a mission early. Default 2.
     */
    requiredCompletionConfirmations?: number;
    /**
     * How long the continuation loop waits for running background tasks to drain before
     * giving up on auto-continuation. Default 7 days (missions legitimately keep background
     * work running for days; Stop and queued user input are the real interrupt paths).
     */
    backgroundDeferralTimeoutMs?: number;
  };
  /**
   * Task-list-driven autonomous continuation (mission mode): when enabled, a turn never
   * ends while the session task list has open items — the loop re-issues model-only
   * continuation turns carrying the full authoritative list. Enabled via the Desktop
   * missionContinuationEnabled setting (-> ZCODE_MISSION_CONTINUATION) or by exporting
   * that env var for standalone CLI runs.
   */
  missionContinuation?: {
    enabled?: boolean;
    /**
     * Explicit per-session override set from the UI (/mission on|off). When set, it wins
     * over the machine-wide env/setting; unset means follow the global default.
     */
    sessionOverride?: boolean;
    /**
     * Consecutive continuation turns with zero task-list progress tolerated before the
     * loop stops (anti-spin valve). Default 100; any list change resets the streak.
     */
    idleContinuationCap?: number;
  };
  /** Token-budget reminder; fixed at runtime creation, off by default (loop/meta-user-context.md). */
  totalTokensReminder?: { enabled?: boolean };
  midConversationSystem?: {
    mode?: "auto" | "force";
  };
  subagents?: {
    enabled?: boolean;
    /**
     * The Agent tool always runs in the background (the model-visible input has no
     * run_in_background flag). Defaults to true; only false restores the legacy shape where
     * run_in_background is optional and omission means foreground. Fixed at runtime creation
     * (07-subagent.md "ZCode current implementation").
     */
    alwaysBackground?: boolean;
    // Longest silence with no child events for a foreground subagent; defaults to the model-stream idle timeout.
    inactivityTimeoutMs?: number;
    autoBackgroundMs?: number;
    backgroundBashMaxMs?: number;
    /**
     * 本 runtime 是子代理时：父会话是否用前台 Agent 启动它。启动时固定，中途转后台不改；
     * 为 true 时后台 Bash 的文案说明最终回复之后不会再有通知（04-bash.md）。
     */
    startedInForeground?: boolean;
    /** 后台 Agent 无进展多久后第一次提醒父会话；之后每次间隔加倍。默认 15 分钟。 */
    backgroundStallNotifyMs?: number;
    /** 无进展提醒的最大间隔。默认 4 小时。 */
    backgroundStallMaxIntervalMs?: number;
    maxTurns?: number;
    outputRootDir?: string;
    profiles?: readonly AgentProfile[];
    builtInModelSelectionOverrides?: Partial<Record<"general-purpose" | "Explore", ModelSelection>>;
  };
  toolAllowlist?: readonly string[];
  toolDisallowlist?: readonly string[];
  /**
   * Defaults to main. Explore child runtimes use the explore toolset to opt into
   * Read-only exploration allowlist; whether direct Glob/Grep belong is the embedded search branch's call.
   * In main mode the allowlist is a plain intersection; explore sub-runtimes add the default read-only set.
   */
  toolset?: "main" | "explore";
  toolConcurrency?: { maxConcurrency?: number };
  runtimeFeatures?: {
    /**
     * Whether to register the node_repl (js) tool.
     * Derived by bootstrap from official-plugin enablement, never self-declared in plain plugin manifests.
     */
    nodeRepl?: boolean;
    /**
     * Whether node_repl may inject agent.browsers; also requires a host-provided browserControlPort.
     */
    browserUse?: boolean;
    /** Whether CUA broker credentials inject into the shared node_repl; not a standalone CUA MCP registration. */
    computerUse?: boolean;
    /**
     * Docs asset dir of the official browser-use plugin, derived by bootstrap from plugin metadata.rootPath;
     * not part of the plugin manifest schema.
     */
    browserDocumentationRoot?: string;
  };
  modelAnomalyGuard?: Partial<ModelAnomalyGuardConfig>;
  mcp?: {
    enabled?: boolean;
    servers?: Record<string, McpServerConfig>;
    /**
     * Process-local provenance supplied by bootstrap after resolving bundled
     * official plugins. Never derive this list from serialized MCP config.
     */
    trustedOfficialCuaServerNames?: readonly string[];
  };
  /**
   * The Session-frozen plugin identity catalog.
   * Built by bootstrap at App creation from plugin loader results; runtime reads it only,
   * resolving `plugin://` references at turn start against live inventory.
   */
  pluginReferenceCatalog?: PluginReferenceCatalog;
  hooks?: HooksRuntimeConfig;
  bashShellSelection?: ExecutionShellSelection | undefined;
  embeddedSearchBackend?: EmbeddedSearchBackend;
  /** Fixed at root-session creation; false disables only Bash's bfs/ugrep prelude. */
  nativeSearchEnhancementsEnabled?: boolean;
  memory?: MemoryRuntimeConfig;
  /** History recovery tolerates unbound; only a complete selection mints this turn's execution Model. */
  modelSelection?: ModelSelection;
  titleGeneration?: {
    enabled?: boolean;
    modelSelection?: ModelSelection;
    timeoutMs?: number;
  };
  parentSessionId?: SessionId;
  taskType?: SessionTaskType;
  /**
   * Dynamic-workflow gradation gate (docs/dynamic-workflow/launch.md "Gray release"): decided by the Host and delivered via
   * the ZCode Protocol; the runtime only consumes. **Absent means on** (in-process embedders rely on this polarity);
   * standalone CLI TUI and headless pass true/false explicitly via --workflow-mode (default disabled, DWG-04),
   * and workflow_child inherits the parent's configuration.
   * false disables the ten workflow tools and changes no other registration policy.
   */
  dynamicWorkflowEnabled?: boolean;
  /**
   * Gradation mode `onDemand` (docs/dynamic-workflow/launch.md "On demand: activation"): the ten workflow
   * tools defer until the session's first `/workflow` (or a GUI Resume / settings / direct launch on this session's runs, or a cold restore whose record
   * already has a workflow). **Absent means register immediately**, same polarity as dynamicWorkflowEnabled; only the protocol server writes true
   * when the Host-delivered mode is onDemand. Activation state belongs to the runtime (dynamicWorkflowToolsActivated).
   */
  dynamicWorkflowToolsOnDemand?: boolean;

  // Context Builder config
  systemPrompt?: string;
  /**
   * Dynamic-workflow subagent identity input: when present, the context builder
   * takes the base + workflow-subagent-contract + persona-overlay path instead of treating the persona as a whole
   * `systemPrompt` replacement. Mutually exclusive with `systemPrompt` (the builder throws).
   */
  workflowActor?: { name?: string; persona?: string };
  /**
   * Selects the subagent-specific context builder for child runtimes. The
   * builder still receives env/date/model data through the normal runtime
   * context snapshot, but assembles provider-visible system sections with the
   * subagent prompt shape instead of the main ContextBuilder stack.
   */
  subagentContext?: {
    agentPrompt: string;
    userInstructions?: ResolvedUserInstructions;
  };
  outputStyle?: OutputStylePromptConfig;
  agentName?: string; // Default: "zcode-agent"
  workingDirectory?: string; // Required for context builder
  /** 本次运行的附加目录，仅用于环境 prompt 展示，不参与配置发现或持久化。 */
  additionalDirectories?: readonly string[];
  /**
   * The workspace path exactly as the caller passed it, for session persistence and local identity recovery.
   * File and command execution still use only the normalized workingDirectory.
   */
  workspacePath?: string;
  /** Persistence isolation only; file and command execution keep using workingDirectory. */
  workspaceIdentity?: WorkspaceId;
  /**
   * 会话所属 workspace 的 key：MCP 工具调用的 `workspace_key`、官方 MCP 授权头等发往 Host 的
   * 请求都以它为身份。受管 worktree 会话 = 项目，不等于工作目录（docs/git/worktree.md §9.3）；
   * 缺省按 workspaceIdentity || 工作目录。
   */
  workspaceKey?: string;
  /**
   * 派生项目身份（权限 project_id、项目记忆目录）使用的目录。受管 worktree 会话映射回
   * 源仓库中对应路径，与 Hook Trust 继承同一规则（docs/git/worktree.md §6.6.3）；缺省 = 工作区根。
   */
  projectDirectory?: string;
  envInfo?: EnvInfo; // Optional, will be auto-detected if not provided
  /**
   * YYYY-MM-DD，缺省由 adapter 解析。只用于 ContextBuilder 日期段的用量统计；
   * 模型看到的日期公告一律取运行时时钟（固定日期请注入 `now`）。
   */
  currentDate?: string;
  userInstructions?: UserInstructionsOptions; // P1: AGENTS.md
  projectContext?: ProjectContext; // P2: auto-detected if not provided
  skillMetadataBudget?: number;
}

export interface ResumeSessionOptions {
  /** Aborts the cold-resume admission wait; never fabricates a Workspace Hook review decision. */
  abortSignal?: AbortSignal;
  traceContext?: TraceContext;
  /** Invocation-level prematerialized result from the cold-resume caller; never cached, re-read from the return after repair. */
  persistedMessages?: MessageWithParts[];
  /**
   * The mode resolved for this invocation. Explicit --mode and headless's yolo default are invocation-level overrides
   * outranking the historical session mode; interactive resume without one stays undefined so history wins.
   */
  modeOverride?: CollaborationMode;
  /**
   * 调用方已算出的完整执行状态（模式与 Plan），覆盖历史 mode 与落盘的执行状态。子会话恢复时传入：
   * 子会话模式必须按父会话当前状态重算，不能沿用子会话落盘时的模式。
   */
  executionStateOverride?: ExecutionState;
}

export interface MainTurnCacheHitAggregate {
  requestCount: number;
  totalInputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
}

export type BackgroundTaskNotificationSealReason = "subagent_terminal" | "subagent_cancelled";

export interface SealBackgroundTaskNotificationsInput {
  reason: BackgroundTaskNotificationSealReason;
  traceContext?: TraceContext;
}

export interface PendingModelChangeTimeline {
  createdAt: number;
  fromModel?: ModelSelection;
  fromModelLabel?: string;
  requestId: string;
  toModel: ModelSelection;
  toModelLabel: string;
}

export interface EnqueueSubagentMessageInput {
  responseId: string;
  agentId: string;
  agentType: string;
  childSessionId: SessionId;
  childToolCallId: string;
  parentToolCallId?: string;
  summary: string;
  message: string;
  traceContext: TraceContext;
}

export interface MemoryRuntimeConfig {
  cliStorageRoot?: string;
  enabled?: boolean;
  /** Whether to schedule automatic Extraction after a successful main turn; defaults to true. */
  extractionEnabled?: boolean;
  storageRoot?: string;
  use?: boolean;
  workspaceIdentity?: string;
}

export type McpStartupPolicy = "blocking" | "background";

export interface AgentRuntimeDeps {
  /** Read-only directory entries; must read from memory synchronously, no I/O during request gathering. */
  getAgentDefinitions?: GetAgentDefinitions;
  /** Read the new parent context once; child execution must not inherit this loader. */
  loadAgentDefinitions?: LoadAgentDefinitions;
  agentTelemetry?: AgentExecutionTelemetryPort;
  agentTelemetryCausation?: AgentTelemetryCausation;
  agentTelemetryCausationMode?: "child" | "linked_root";
  appVersion?: string;
  eventStore: SessionEventStorePort;
  sessionStore?: SessionStorePort;
  sessionMailboxPort?: SessionMailboxPort;
  modelFactory: RuntimeModelFactory;
  /** Optional host capability: resolve explicit intent for future executions; never mutates a frozen Model. */
  resolveEffectiveModelSelection?: (selection: ModelSelection) => EffectiveModelSelectionResult;
  modelIoDir?: string;
  providerRuntimeHeadersPort?: ProviderRuntimeHeadersPort;
  /** 回复语言来源：Host 的回复语言设置，只给主线程注入；没有设置时为 null（runtime 发清除公告），读取失败时 reject（runtime 跳过本次公告）。见 docs/i18n/agent-reply-language.md。 */
  readReplyLanguage?: (input: {
    sessionId: SessionId;
    signal?: AbortSignal;
    traceContext: TraceContext;
  }) => Promise<string | null>;
  permissionService?: PermissionService;
  permissionBroker?: PermissionBrokerPort;
  toolScheduler?: ToolScheduler;
  toolRegistry?: ToolRegistry;
  toolExecutor?: ToolExecutor;
  hookRunner?: HookRunner;
  workspaceHookAdmission?: WorkspaceHookRuntimeAdmissionPort;
  workspaceHookSnapshot?: WorkspaceHookBundleSnapshot;
  executionPort?: ExecutionPort;
  /** browser-use control port; passed through to ToolExecutionContext.browserControlPort for node_repl. */
  browserControlPort?: BrowserControlPort;
  fileSystemPort?: FileSystemPort;
  httpClientPort?: HttpClientPort;
  imageProcessorPort?: ImageProcessorPort;
  pdfDocumentPort?: PdfDocumentPort;
  skillPort?: SkillPort;
  /** child 工厂返回的借用端口自带标记；历史 parentSessionId 不决定连接所有权。 */
  mcpPort?: McpPort;
  mcpConfigurationSource?: McpConfigurationSource;
  mcpToolCatalogPort?: McpToolCatalogPort;
  /**
   * MCP 启动策略，由入口显式传入，默认 blocking：首个请求等全部 server 启动结束。
   * background 只用缓存命中与已就绪 server 的工具，其余 server 就绪后在下一次正常请求生效。
   */
  mcpStartupPolicy?: McpStartupPolicy;
  subagentPort?: SubagentPort;
  coordinatorResponsePort?: CoordinatorResponsePort;
  /** Port for workflow actors to submit final results; its presence is submit_result's registration gate. */
  workflowSubmitPort?: WorkflowSubmitPort;
  /**
   * Mono-subagent typed `submit_result`: when present, the registered declaration is `{ result: <this schema> }` rather than
   * arbitrary JSON. Only the
   * provider-visible declaration and strict eligibility change; handler, permissions, and terminal semantics match the workflowSubmitPort-only case.
   * Ignored without the port — the port is the registration gate.
   */
  workflowSubmitSchema?: JsonSchema;
  /**
   * Port for workflow actors to escalate blocking questions; its presence is escalate's registration gate. Same injection and gate as workflowSubmitPort.
   */
  workflowEscalatePort?: WorkflowEscalatePort;
  /**
   * Per-ask WebSearch budget for workflow actors (the driver owns counting and resets). Absent
   * means unlimited, so main sessions and Agent subagents are unaffected.
   */
  webSearchBudget?: WorkflowWebSearchBudgetPort;
  /**
   * Process-level admission port for model requests: when present, every attempt
   * draws a ticket through it first, riding the call context to the adapter. dwf actor runtimes get the driver's per-actor
   * wrapper (gate-constrained); the main runtime gets the governor's observer (signals only). Absent means no gate.
   */
  modelRequestAdmission?: ModelRequestAdmission;
  /**
   * 主代理 subagent（`Agent` 工具）的准入端口工厂：派生 subagent 时以**当前**父 sessionId 调用，
   * 结果作为子 runtime 的 `modelRequestAdmission`（受闸门约束，同一父会话的 subagent 共用一条队列）。
   * 缺席时子 runtime 沿用父的 `modelRequestAdmission`。
   */
  subagentModelRequestAdmission?: (parentSessionId: string) => ModelRequestAdmission;
  onOffPeakLifecycleEvent?: (
    event: import("./off-peak/lifecycle.js").OffPeakLifecycleEvent,
  ) => void;
  workflowPort?: WorkflowPort;
  /** Workflow-run submit/observe/cancel port; present, CreateWorkflow really starts; absent, placeholder diagnostics. */
  dynamicWorkflowRunPort?: DynamicWorkflowRunPort;
  dynamicWorkflowSnippetPort?: DynamicWorkflowSnippetPort;
  /** Model-catalog port; absent, ListModels reports the missing capability and CreateWorkflow's subagent_model is denied. */
  modelCatalogPort?: ModelCatalogPort;
  runtimeTaskRegistry?: RuntimeTaskRegistry;
  artifactStore?: ToolArtifactStorePort;
  sessionControl?: SessionControlBinding;
  automationPort?: AutomationPort;
  offPeakPort?: OffPeakPort;
  topicResourcePort?: TopicResourcePort;
  pluginDiscoveryPort?: PluginDiscoveryPort;
  contextSourcePort?: ContextSourcePort;
  eventSink?: SessionEventSink;
  logger?: Logger;
  traceContext?: TraceContext;
  contextBuilder?: ContextBuilder; // Optional, will be created from config
  now?: () => Date;
  isRemoteWorkspace?: () => boolean;
  memoryRoot?: string;
}

export interface RuntimeModelFactoryInput {
  selection: ModelSelection;
  /** Bound only to the Model created here; never enters the public ModelRequest or session persistence. */
  requestDependencies?: ModelRequestDependencies;
}

export type RuntimeModelFactory = (input: RuntimeModelFactoryInput) => Model;

/**
 * Provider runtime-headers port facing the protocol client.
 *
 * The input sessionId must route to a client-held session. A child's ledger identity must not
 * hit client requests directly, or the client finds no session, returns nothing, and the first model request hangs.
 * Child runtimes derive ports via deriveChildClientPorts, routing requests to the client session the parent bound.
 */
export interface ProviderRuntimeHeadersPort {
  shouldRefreshBeforeModelRequest?(input: { providerId: string; modelId: string }): boolean;
  refreshBeforeModelRequest(input: {
    accountAccess?: ZCodeProviderAccountAccess;
    expectedAccountScope?: string;
    rejectedProjectTokenFingerprint?: string;
    abortSignal?: AbortSignal;
    modelId: string;
    providerId: string;
    reason: RequestVerificationReason;
    sessionId: SessionId;
    traceContext: TraceContext;
    turnId?: TurnId;
  }): Promise<{
    headersApplied: boolean;
    requestAuth?: ModelRequestAuth;
  }>;
}

export interface TurnResult {
  response: string;
  turnId: TurnId;
  traceId: TraceId;
  usage?: ModelUsageSummary;
  events: SessionEvent[];
  projection: SessionProjection;
}

/**
 * Execution-time constraints of the standard Submission Selection. It carries no Provider/Model static facts
 * and never becomes a second source for the Session Selection.
 */
export interface ModelExecutionContext {
  offPeak?: { executionId: string; ticketId: string; providerErrorCode: string };
  /** Skips automatic Project Memory Extraction for this turn only; never mutates Session Memory config. */
  memoryExtraction?: "skip";
  selectionScope: "execution";
  /** 接纳加速输入前固定的 Session 候选；仅在内存中随本条命令传递。 */
  highspeedFallbackSelection?: ModelSelection;
  requestDependencies?: ModelRequestDependencies;
  subagents?: {
    foregroundModel: "submission";
    background: "deny" | "allow";
  };
  /**
   * When this execution's Selection fails, fall back to the original model within the same Turn (keep committed history, swap only remaining-request
   * models) instead of failing the turn. The trigger must be declared by the initiator: `providerId` restricts matches to the execution
   * Selection's provider, `rules` match in declaration order with the first hit deciding the reason, and a default `providerErrorCode`
   * covers any failure of that provider. core never hardcodes on provider id, model name, or error text.
   * The fallback target prefers `target` (the initiator's card-time submission choice, i.e. the session's original model), then the resident Session Selection;
   * if neither resolves there is nowhere to go — fail on the real error.
   */
  selectionFallback?: {
    providerId: string;
    rules: Array<{
      reason: TurnExecutionModelFallbackReason;
      providerErrorCode?: string;
    }>;
    target?: ModelSelection;
  };
}

export interface ExecuteTurnOptionsBase {
  /** 内存后台命令归属；不进入 canonical intent 或持久化模型默认。 */
  offPeakExecutionId?: string;
  executionSelection?: ModelSelection;
  abortSignal?: AbortSignal;
  browserAmbientContext?: {
    tabCount: number;
    currentUrl?: string;
  };
  continueActiveTargetAfterTurn?: boolean;
  displayInput?: string;
  /**
   * From this index on, `input` is caller-appended engine text (dwf ask footer / nudge). It only enters TurnStarted and user
   * message metadata for GUI collapsing; model history and the persisted text part stay verbatim (amend-resume transcription needs it all).
   */
  epilogueStart?: number;
  inputId?: string;
  intent?: TurnInputIntentMetadata;
  sharedContextRefs?: TurnInputIntentMetadata["sharedContextRefs"];
  queryId?: QueryId;
  inputSource?: SyntheticUserMessageSource;
  inputPresentation?: RuntimeInputPresentation;
  inputVisibility?: MessageVisibility;
  originMeta?: BackgroundResultOriginMeta;
  /** Freezes the whole background-notification batch's causal origin; never used for display. */
  backgroundSource?: BackgroundResultOriginMeta["backgroundSource"];
  /** Set by the runtime command drain: this turn consumed subagent background results. */
  backgroundSubagentResultConsumed?: boolean;
  /** Set by the runtime command drain: this turn consumed a dynamic-workflow run notification (completion / question). */
  workflowResultConsumed?: boolean;
  recordedInputMessageId?: MessageId;
  skipInputRecord?: boolean;
  skipUserPromptSubmitHooks?: boolean;
  targetId?: string;
  /** Tools hidden from the provider for this turn only; never mutates the session runtime's persistent tool surface. */
  toolDisallowlist?: readonly string[];
  traceContext?: TraceContext;
  /** This submission's Selection, for this execution only, bindable to per-request dependencies. */
  modelExecution?: ModelExecutionContext;
}

export type ExecuteTurnOptions = ExecuteTurnOptionsBase &
  import("@zcode/contracts").TurnBackgroundAttribution;

/**
 * Args for core prompt admission. Bootstrap supplies input facts and desired delivery semantics only;
 * the start/queue choice is made atomically by the AgentRuntime owning the session state.
 */
export type PromptAdmissionOptions = ExecuteTurnOptions & {
  commandKind?: "sendText" | "sendGoalCommand" | "compact";
  delivery?: "auto" | "start_turn" | "steer_active_turn";
  expectedTurnId?: TurnId;
  /** Product queue semantics while busy; core falls back to queue for attachments or unsteerable input. */
  queueDelivery?: "guide" | "queue";
  /** Force the FIFO; for carrying transient runtime models installable only in a future standalone turn. */
  requireQueue?: boolean;
  /** Internal callers such as queue promotion require idle admission; otherwise reject immediately. */
  requireIdle?: boolean;
};

/** composer 编辑态写回排队项（docs/ui/composer-edit-mode.md）；可选字段缺省 = 保留原值。 */
export interface EditPendingInputOptions {
  pendingInputId: string;
  /**
   * 缺省 = 保留原输入，只改配置（applyQueueItemsConfig）。不能由调用方用投影 text 回填：
   * 投影 text 经过 genUi 归一化，写回会丢掉输入里的上下文。
   */
  newText?: string;
  /** 携带时必须持有该编辑器的锁；成功后同一调用释放锁。 */
  editorId?: string;
  attachmentRefs?: NonNullable<TurnInputIntentMetadata["attachmentRefs"]>;
  attachments?: PendingTurnAttachment[];
  conversationQuotes?: TurnInputIntentMetadata["conversationQuotes"];
  modelSelection?: ModelSelection;
  mode?: TurnInputIntentMetadata["mode"];
  planEnabled?: boolean;
  /** 用户改了模型：入队时冻结的 Highspeed 卡不能再覆盖用户的新选择。 */
  dropHighspeed?: boolean;
}

/** editLocked = 该项被他人锁定且调用方未持锁；lockLost = 调用方声明的锁已不在。 */
export type EditPendingInputResult = "edited" | "missing" | "editLocked" | "lockLost";

export type LockPendingInputEditResult = "locked" | "missing" | "reserved" | "lockedByOther";

export type PromptAdmissionReceipt =
  | {
      kind: "started";
      completion: Promise<TurnResult>;
      turnId: TurnId;
    }
  | TurnSteerResult;

export type ActiveTargetLoopTrigger = "manual" | "user-prompt" | "task-notification";

export interface ContinueActiveTargetLoopOptions {
  abortSignal?: AbortSignal;
  inputId?: string;
  intent?: TurnInputIntentMetadata;
  traceContext?: TraceContext;
  trigger: ActiveTargetLoopTrigger;
  verifyBeforeFirstContinue?: boolean;
}

export interface ActiveForegroundExecutionState {
  controller: AbortController;
  disposeParentAbort: () => void;
  foregroundExecutionId: string;
  preserveQueueAutoDrainOnCancel: boolean;
  /** Queue promotion preempts the turn without pausing an active session goal. */
  suppressGoalPauseOnCancel: boolean;
}

export interface StopActiveForegroundExecutionOptions {
  expectedForegroundExecutionId?: string;
  preserveQueueAutoDrainOnCancel?: boolean;
  reason?: string;
  suppressGoalPauseOnCancel?: boolean;
}

export type StopActiveForegroundExecutionResult =
  | { kind: "stopped"; foregroundExecutionId: string }
  | { kind: "idle" }
  | { kind: "mismatch"; activeForegroundExecutionId: string };

export type ForegroundPromotionLeaseMode = "after-current" | "idle-only";

export interface ForegroundPromotionLeaseState {
  leaseId: string;
  promotedInputId: string;
}

export type AcquireForegroundPromotionLeaseResult =
  | { kind: "acquired"; leaseId: string }
  | { kind: "busy" }
  | { kind: "conflict"; leaseId: string };

export interface ActiveTurnInfo {
  kind: ActiveTurnKind;
  /** This turn's inputId (same value as TurnStarted.inputId); the anchor for workflow-run provenance. */
  inputId?: string;
  queueLength: number;
  steerable: boolean;
  turnId: TurnId;
}

export interface WorkspaceRewindRestoredFile {
  action: "delete" | "restore";
  bytesWritten?: number;
  path: string;
}

export interface WorkspaceRewindResult {
  checkpoint?: CheckpointCreatedPayload;
  evaluation?: RewindTargetEvaluation;
  restoredFiles: WorkspaceRewindRestoredFile[];
  response: string;
  rewindId: string;
  strategy: RewindStrategy;
}

export type WorkspaceFileRewindAction = "restore" | "delete";

export type WorkspaceFileRewindUnsafeReason =
  | "checkpoint_missing"
  | "checkpoint_unreadable"
  | "external_modified"
  | "file_read_failed"
  | "unsupported_checkpoint";

export interface WorkspaceFileRewindSafeFile {
  action: WorkspaceFileRewindAction;
  operationCount: number;
  path: string;
  toolNames: string[];
}

export interface WorkspaceFileRewindUnsafeFile {
  currentHash?: string;
  expectedHash?: string;
  message?: string;
  operationCount: number;
  path: string;
  reason: WorkspaceFileRewindUnsafeReason;
  toolNames: string[];
}

export interface WorkspaceFileRewindIgnoredFile {
  operationCount: number;
  path: string;
  reason: "bash_ignored";
  toolNames: string[];
}

export interface WorkspaceFileRewindPreview {
  canApply: boolean;
  ignoredFiles: WorkspaceFileRewindIgnoredFile[];
  safeFiles: WorkspaceFileRewindSafeFile[];
  unsafeFiles: WorkspaceFileRewindUnsafeFile[];
}

export interface WorkspaceFileRewindApplyResult {
  applied: boolean;
  preview: WorkspaceFileRewindPreview;
  response: string;
}

export interface ConversationRewindResult {
  branchGeneration?: number;
  evaluation?: RewindTargetEvaluation;
  keptMessageCount: number;
  response: string;
  rewindId: string;
  strategy: RewindStrategy;
  targetMessageId: MessageId;
}

export interface WorkspaceForkResult {
  checkpoint?: CheckpointCreatedPayload;
  copiedMessageCount: number;
  forkedSessionId: SessionId;
  parentSessionId: SessionId;
  targetMessageId: MessageId;
  targetCheckpointId?: string;
  restoredFiles: WorkspaceRewindRestoredFile[];
  response: string;
}

/** The target product turn's raw transcript segment, pinned by the V4 resolver. */
export type StableConversationForkTarget = StableForkTargetMetadata;

/** Explicit none, or the fork point's full goal/verifier snapshot; undefined means legacy data. */
export type StableConversationForkGoalBoundary = StableForkGoalBoundaryMetadata;

export type StableConversationForkChildMetadata = ForkChildSessionMetadata;

/**
 * 显式 forkAssistant 把子会话放到同一 workspace 下的另一个 cwd（受管 worktree，
 * docs/git/worktree.md §8.2）。bootstrap 负责解析并校验；core 只写入子会话。
 */
export interface StableConversationForkTargetCwd {
  /** 子会话 cwd，同时写入 session.directory / path。workspaceID 沿用父会话（本地为空）。 */
  directory: string;
  /** 权限与记忆使用的项目 ID：由 cwd 映射回源仓库路径派生（§6.6.3），映射失败时按 cwd。 */
  projectID: ProjectId;
  /** 追加在复制历史之后的 "已创建 worktree" 时间线事实。 */
  worktreeCreation: WorktreeCreationFact;
}

export interface StableConversationForkOptions {
  forkedSessionId?: SessionId;
  /** 缺省 = 父会话 cwd（原行为）。 */
  targetCwd?: StableConversationForkTargetCwd;
  modelSelection?: ModelSelection;
  goalBoundary: StableConversationForkGoalBoundary;
  sourceCommandId: string;
  revisionAtDecision?: number;
  target: StableConversationForkTarget;
  traceContext?: TraceContext;
}

/** Creates a hidden side-screen child from the parent's stable persisted boundary; no goal/queue/blocking state copied. */
export interface SelectionSideChatCreateOptions {
  modelSelection?: ModelSelection;
  sourceCommandId: string;
  revisionAtDecision?: number;
  traceContext?: TraceContext;
}

export interface ConversationBeforeInputForkOptions {
  modelSelection?: ModelSelection;
  forkedSessionId?: SessionId;
  goalBoundary: StableConversationForkGoalBoundary;
  sourceCommandId: string;
  targetMessageId: MessageId;
  targetProductTurnId: string;
  targetTranscriptTurnId: string;
  initialInput: ForkCommitBundle["initialInput"];
  commandFact: ForkCommitBundle["commandFact"];
  traceContext?: TraceContext;
}

export interface WorkspaceCheckpointSummary {
  checkpointId: string;
  compactBoundaryId?: string;
  coveredByCompact?: boolean;
  createdAt: Date;
  diffRef?: string;
  fileCount?: number;
  messageId: MessageId;
  targetMessageId?: MessageId;
  toolMessageId?: MessageId;
  preview?: string;
  scope: RewindScope;
  snapshotRef: string;
}

export interface RuntimeTurnFileChangeEntry {
  afterContent?: string;
  beforeContent: string | null;
  fallbackAdditions: number;
  fallbackDeletions: number;
  path: string;
  toolNames: Set<string>;
  writeCount: number;
}

export type RuntimeTurnFileChangeMap = Map<string, RuntimeTurnFileChangeEntry>;

export interface CompactTimelineContext {
  operationId: string;
  messageId: MessageId;
  partId: PartId;
  trigger: CompactTrigger;
  phase: CompactPhase;
  compactReason: CompactReason;
  sourceCommandId?: string;
  startedAt: number;
  preCompactTokenCount?: number;
}

export interface ResumeSessionResult extends SessionHistoryHydrationResult {
  directory: string;
  /** Current resume candidate: a bare valid model identity may appear for UI re-selection; the Runtime is not bound yet. */
  modelSelection?: ModelSelection;
  /** Whether resume wrote back compact repairs the current materialization cannot fully express. */
  persistedMessagesReloadRequired: boolean;
  readFileStateRestoredCount: number;
  readFileStateSkippedUnreadableEditCount: number;
  traceId: TraceId;
}

export interface PermissionDecisionResult {
  allowed: boolean;
  reason?: string;
  modifiedInput?: unknown;
  permissionUpdates?: PermissionUpdate[];
}

export interface ExecuteToolsOptions {
  toolSearch?: ToolSearchExecutionContext;
  pluginDiscoveryUi?: boolean;
  /** 产生这批调用的 assistant 回复；未注册 MCP 工具的等待预算按它共享。 */
  responseId?: string;
  automationTurn?: boolean;
  automationId?: string;
  offPeakTurn?: boolean;
  signal?: AbortSignal;
  traceContext?: TraceContext;
  /** Passed only to the Agent child this turn waits on synchronously. */
  subagentModelOverride?: import("@zcode/contracts").SubagentRunOptions["modelOverride"];
  model?: Model;
  onBatchStart?: (toolCallIds: string[]) => Promise<void>;
}

export interface ExecuteToolsResult {
  results: ToolExecutionResult[];
  events: SessionEvent[];
}

export type ActiveTurnKind = "regular" | "compact" | "rewind";

export const INLINE_TEXT_ATTACHMENT_MAX_BYTES = 64 * 1024;

export const INLINE_MEDIA_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

export const MAX_IMAGE_ATTACHMENT_DIMENSION = 2000;

export interface ResolvedTurnAttachment {
  contentBlock: ModelMessageContentBlock;
  filename?: string;
  metadata: AttachmentStorageMetadata;
  mime: string;
  source?: FilePartSource;
  url: string;
}

export interface PreparedImageData {
  dataUrl: string;
  mediaType: string;
  metadata?: AttachmentStorageMetadata["image"];
}

export interface ActiveTurnSteeringState {
  kind: ActiveTurnKind;
  // When the active turn is stopped, a goal reminder must not inject into not-yet-closed tool results.
  // Deferral opens only inside the regular model/tool loop; on exit close first, then materialize pending.
  goalStateChangeReminderDeferralOpen: boolean;
  pendingGoalStateChangeReminder?: {
    text: string;
  };
  pendingInputs: PendingTurnInput[];
  steerable: boolean;
  traceContext: TraceContext;
  turnId: TurnId;
  /** This turn's inputId (same source as TurnStarted.inputId); regular turns record it at beginActiveTurn. */
  inputId?: string;
}

export interface ActiveTurnStartReservation {
  kind: ActiveTurnKind;
  traceContext: TraceContext;
  turnId: TurnId;
}

export interface DrainedPendingInputDiagnostics {
  pluginDiscoveryUi?: boolean;
  injectedMessageIds: MessageId[];
  /** Atomic Submission config carried by the inline guide; consumed at the next model-step boundary. */
  intent?: TurnInputIntentMetadata;
  latestMessageId: MessageId | undefined;
  pendingInputIds: string[];
  queryIds?: QueryId[];
  /** Immutable entries this drain committed to canonical history, letting turn-local queries advance in lockstep. */
  runtimeEntries: readonly RuntimeMessageEntry[];
  /** Tool-hide list carried by this drain's input; it must remain in force for the next provider request. */
  toolDisallowlist?: readonly string[];
  /** 本次取出的输入里至少一条是用户亲手 steer 的（`user_steer`）；信箱、工具跟进、协调者都不算。 */
  userSteered: boolean;
}

export interface ProviderContextUsageSnapshot {
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  contextUsageTokens?: number;
  inputTokens: number;
  messageCount: number;
  model: { providerId: Model["providerId"]; modelId: Model["modelId"] };
  outputTokens?: number;
  recordedAt: number;
  traceId: TraceId;
  turnId?: TurnId;
}

export interface RunModelTextRequestOptions {
  toolSearchEnabled?: boolean;
  abortSignal?: AbortSignal;
  assistantMessageId: MessageId;
  events: SessionEvent[];
  maxOutputTokens?: number;
  latestRealUserMessageIndex?: number;
  messages: ModelInputMessage[];
  /** Canonical provenance index-aligned with messages; local usage accounting only. */
  sourceEntries?: readonly (RuntimeMessageEntry | undefined)[];
  /** 与 messages 按索引对应的全部来源条目（含 attachment），仅用于 context 组成统计。 */
  originEntries?: readonly (readonly RuntimeMessageEntry[])[];
  model: Model;
  onStreamSnapshot?: (snapshot: RuntimeModelStreamSnapshot) => void;
  onStreamReasoningDelta?: (text: string) => void;
  onStreamTextDelta?: (text: string) => void;
  onStreamToolCall?: (toolCall: ModelToolCall) => void;
  onModelNetworkStatus?: (event: ModelNetworkStatusEvent) => void;
  streamRecovery?: ModelStreamRecoveryStatus;
  tools: ModelToolContract[];
  traceContext: TraceContext;
}

export interface RuntimeModelStreamSnapshot {
  /** 当前轮（最后一个服务端内置工具之后）的内容；之前的轮在 providerToolRounds。 */
  reasoning: ModelReasoningContentBlock[];
  text: string;
  /** 当前轮按到达顺序的文字块；`text` 是它们的直接拼接。 */
  textBlocks?: ModelTextContentBlock[];
  providerToolRounds?: readonly ProviderToolRound[];
}

export interface StreamedToolExecutionResult {
  input: Record<string, unknown>;
  ledgerRecorded?: boolean;
  partID: PartId;
  result: ToolExecutionResult;
  toolCallId: ToolCallId;
}

export interface RuntimeModelTextResult {
  contextUsageBreakdown?: ContextUsageBreakdownItem[];
  finishReason: string;
  providerMetadata?: Record<string, unknown>;
  reasoning?: ModelReasoningContentBlock[];
  text: string;
  /** 最后一轮按到达顺序的文字块；`text` 是它们的直接拼接。缺失时按旧数据写入和回放。 */
  textBlocks?: ModelTextContentBlock[];
  toolCalls?: ModelToolCall[];
  /** 服务端内置工具切出的前序轮次；text/reasoning 只保留最后一轮。 */
  providerToolRounds?: ProviderToolRound[];
  usage: ModelUsage;
  /** 结果来自签名修复后的重试，提交 assistant 时要记 signedReasoningReset。 */
  signedReasoningReset?: boolean;
}

export type ParsedRewindCommand =
  | {
      action: "apply";
      targetCheckpointId?: string;
    }
  | {
      action: "fork";
      targetCheckpointId?: string;
    }
  | {
      action: "cascade-message";
      scope: RewindScope;
      targetMessageId: MessageId;
    }
  | {
      action: "message";
      scope: RewindScope;
      targetMessageId: MessageId;
    }
  | {
      action: "status";
    };

export type ContextUsageTokenMethod = "estimated" | "provider_count" | "proportional_estimate";

export type ContextUsageConfidence = "high" | "medium" | "low";

export interface ContextUsageMetric {
  chars: number;
  confidence: ContextUsageConfidence;
  tokenMethod: ContextUsageTokenMethod;
  tokenizer: string;
  tokens: number;
}

export interface ContextUsageCategory extends ContextUsageMetric {
  name: string;
  percentTokens: number;
  source:
    | "system_prompt"
    | "meta_user_context"
    | "skills"
    | "tool_prompt"
    | "system_tool_schemas"
    | "mcp_tool_schemas"
    | "messages";
}

export interface ContextUsageToolDetail extends ContextUsageMetric {
  name: string;
  readOnly?: boolean;
  serverName?: string;
  sideEffectScope?: string;
  source: "system_tool" | "mcp_tool";
}

export interface ContextUsageSkillDetail extends ContextUsageMetric {
  name: string;
  path: string;
  scope: string;
  source: string;
}

export interface ContextUsageMessageRoleBreakdown extends ContextUsageMetric {
  count: number;
  role: string;
}
