import {
  createBorrowedSubagentMcpAccess,
  isBorrowedMcpPort,
} from "../subagent/borrowed-mcp-port.js";
import { createMcpSession, type McpSession } from "../mcp/runtime/session.js";
import { configureOffPeakRuntime, controlOffPeakRuntime } from "./off-peak/runtime.js";
import {
  createTurnAgentDefinitions,
  createAgentDefinitionsReader,
  type GetAgentDefinitions,
} from "../subagent/definitions.js";
import { DEFAULT_ZCODE_MODEL_CONTEXT_BUDGET_STRATEGY, resolveExecutionState } from "@zcode/shared";
import type { BackgroundBashOutputResult } from "@zcode/shared";
import type { ModelRequestSessionFeature } from "@zcode/contracts";
import {
  createDenyPermissionBroker,
  createRootTraceContext,
  createToolRegistry,
  defaultPermissionConfig,
  EventReducer,
  MessageHistoryImpl,
  PermissionService,
  ToolScheduler,
  traceContextToLogContext,
} from "./deps.js";
import type {
  CollaborationMode,
  Logger,
  BackgroundTaskCancelResult,
  SessionEvent,
  MessageId,
  Model,
  ModelSelection,
  ModelSelectionOrigin,
  ModelToolContract,
  PermissionBrokerPort,
  PermissionBrokerRequest,
  ProjectId,
  SessionEventSink,
  SessionEventStorePort,
  SessionId,
  SessionProjection,
  SessionStorePort,
  SessionGoal,
  SavedWorkflowScope,
  TargetChangedPayload,
  DynamicWorkflowRunProgressPayload,
  UserInputAutoResolutionUpdatedPayload,
  ContextSourcePort,
  ExecutionPort,
  FileSystemPort,
  ImageProcessorPort,
  PdfDocumentPort,
  SkillLoadOutcome,
  SkillPort,
  McpPort,
  DynamicWorkflowRunPort,
  ModelCatalogPort,
  SubagentPort,
  ToolArtifactStorePort,
  ToolCallId,
  TraceContext,
  TurnSteerInput,
  TurnInputIntentMetadata,
  TurnSteerResult,
  ToolCall,
  TurnState,
  MessageHistory,
  ReadFileStateMap,
  ToolSchedule,
  ToolExecutor,
  ToolRegistry,
  ContextBuilder,
  ContextBuildResult,
  ContextSourceSnapshot,
  ExecutionShellSelection,
  HookRunner,
  PendingInputEditLock,
  TurnId,
} from "./deps.js";
import { installAgentRuntimeMethods } from "./methods/index.js";
import type { StartSavedWorkflowRunResult } from "./methods/dynamic-workflow-run-start.js";
import type {
  AmendWorkflowRunSettingsInput,
  AmendWorkflowRunSettingsResult,
} from "./methods/dynamic-workflow-run-settings.js";
import { createRuntimeCommandQueue } from "./command-queue.js";
import type { RuntimeCommandQueue } from "./command-queue.js";
import type {
  ModelConnectivityTestInput,
  WorkspaceGenerateTextInput,
  WorkspaceGenerateTextResult,
} from "./methods/workspace-generate-text.js";
import type {
  RuntimeBackgroundStopOptions,
  RuntimeBackgroundStopResult,
} from "./methods/background.js";
import { initializeRuntimeTooling } from "./helpers/runtime-tools.js";
import {
  createTotalTokensBudgetState,
  type TotalTokensBudgetState,
} from "./helpers/total-tokens-budget.js";
import {
  resolveInitialDynamicWorkflowToolsActivated,
  type DynamicWorkflowActivationSource,
} from "./methods/dynamic-workflow-activation.js";
import type {
  ActiveTurnInfo,
  ActiveForegroundExecutionState,
  AcquireForegroundPromotionLeaseResult,
  ActiveTurnStartReservation,
  ActiveTurnSteeringState,
  AgentRuntimeConfig,
  AgentRuntimeDeps,
  ContinueActiveTargetLoopOptions,
  ConversationBeforeInputForkOptions,
  ConversationRewindResult,
  ExecuteToolsOptions,
  ExecuteToolsResult,
  ExecuteTurnOptions,
  PromptAdmissionOptions,
  PromptAdmissionReceipt,
  ForegroundPromotionLeaseMode,
  ForegroundPromotionLeaseState,
  PendingModelChangeTimeline,
  PermissionDecisionResult,
  MainTurnCacheHitAggregate,
  RuntimeTurnFileChangeMap,
  ResumeSessionOptions,
  ResumeSessionResult,
  SelectionSideChatCreateOptions,
  StableConversationForkOptions,
  StopActiveForegroundExecutionOptions,
  StopActiveForegroundExecutionResult,
  TurnResult,
  WorkspaceCheckpointSummary,
  WorkspaceFileRewindApplyResult,
  WorkspaceFileRewindPreview,
  WorkspaceForkResult,
  EditPendingInputOptions,
  EditPendingInputResult,
  LockPendingInputEditResult,
  McpStartupPolicy,
} from "./types.js";
import type { AgentRuntimeInternal } from "./internal.js";
import { InMemoryRuntimeTaskRegistry, type RuntimeTaskRegistry } from "../runtime-task/registry.js";
import type { WorkflowBlockedReminderClock } from "../runtime-task/workflow-blocked-reminder.js";
import type { BackgroundSubagentStallClock } from "../subagent/background-stall.js";
import { createWorkflowBlockedReminder } from "./methods/dynamic-workflow-blocked-reminder.js";
import { createSubagentStallReminder } from "./methods/subagent-stall-reminder.js";
import { createMemoryRecallState } from "../memory/recall/index.js";
import type { MemoryRecallState } from "../memory/recall/index.js";
import type { ChildClientPortsContext, ClientFacingPorts } from "./helpers/child-client-ports.js";
import type { ProjectMemoryRecallPrefetch } from "./helpers/project-memory-recall.js";
import type { ProjectMemoryExtractionScheduler } from "./helpers/project-memory-extraction.js";
import type { ProjectMemoryUpdate } from "./helpers/project-memory-dream.js";
import { projectPersistentAgentMemoryTools } from "../subagent/persistent-memory.js";
import { RuntimeTelemetryFacade } from "../telemetry/runtime-telemetry.js";
import type { WorkspaceHookRuntimeAdmissionPort } from "../hooks/workspace-hook-runtime-admission.js";
import { disposeNodeReplSession } from "../tool/handlers/node-repl.js";
import { cloneModelSelection } from "./model-selection.js";

/** session 启动时本 caller 等待 OAuth 授权的上限；授权事务本身继续存活。 */
const MCP_SESSION_OAUTH_WAIT_MS = 15_000;
/** child 创建时等待范围内仍在连接的 server 的上限。 */
const MCP_CHILD_SERVER_WAIT_MS = 30_000;

// oxlint-disable typescript-eslint/no-unsafe-declaration-merging
export class AgentRuntime {
  controlOffPeakExecution(
    input: import("@zcode/shared").OffPeakControlParams,
  ): Promise<import("@zcode/shared").OffPeakControlResult> {
    return controlOffPeakRuntime(
      this as unknown as import("./internal.js").AgentRuntimeInternal,
      input,
    );
  }
  private sessionId: SessionId;
  private turnNumber: number;
  private config: AgentRuntimeConfig;
  private appVersion: string;
  private permissionService: PermissionService;
  private permissionBroker: PermissionBrokerPort;
  private toolScheduler: ToolScheduler;
  private eventReducer: EventReducer;
  private eventStore: SessionEventStorePort;
  private rootTraceContext: TraceContext;
  private logger?: Logger;
  private eventSinks = new Set<SessionEventSink>();
  private now: () => Date;
  private isRemoteWorkspace: () => boolean;
  private registry: ToolRegistry;
  private executor: ToolExecutor;
  private hookRunner?: HookRunner;
  private workspaceHookAdmission?: WorkspaceHookRuntimeAdmissionPort;
  private modelFactory: AgentRuntimeDeps["modelFactory"];
  private modelIoDir?: string;
  private providerRuntimeHeadersPort?: AgentRuntimeDeps["providerRuntimeHeadersPort"];
  private readReplyLanguage?: AgentRuntimeDeps["readReplyLanguage"];
  private browserControlPort?: AgentRuntimeDeps["browserControlPort"];
  /** Model-request admission port; travels into the call context with every model request. */
  private modelRequestAdmission?: AgentRuntimeDeps["modelRequestAdmission"];
  private sessionModelSelection: ModelSelection | undefined;
  private messageHistory: MessageHistory;
  private readFileState: ReadFileStateMap;
  private cachedTools: ModelToolContract[] | null = null;
  private sessionControlKind: "cli" | "app" | undefined;
  /** launch.md "On demand: activation": onDemand sessions are born false; `activateDynamicWorkflowTools` flips them to true. */
  private dynamicWorkflowToolsActivated: boolean;
  private dynamicWorkflowActivationSource?: DynamicWorkflowActivationSource;
  /** docs/design/v2/model/session-features-header.md：本会话用过的能力标签，出生为空。 */
  private sessionFeatures = new Set<ModelRequestSessionFeature>();
  private sessionFeaturesWrite: Promise<void> = Promise.resolve();
  private contextBuilder: ContextBuilder | null = null;
  private contextInitialized = false;
  private contextSourceSnapshot?: ContextSourceSnapshot;
  private latestContextBuildResult?: ContextBuildResult;
  private memoryRoot?: string;
  private memoryIndexContent?: string;
  private memoryRecallState: MemoryRecallState;
  private memoryRecallPrefetch?: ProjectMemoryRecallPrefetch;
  private memoryExtractionScheduler?: ProjectMemoryExtractionScheduler;
  private memoryDreamLastScanAtMs = 0;
  private pendingMemoryUpdate?: ProjectMemoryUpdate;
  private contextSourcePort?: ContextSourcePort;
  private skillPort?: SkillPort;
  private mcpPort?: McpPort;
  private mcpSession?: McpSession;
  private mcpStartupPolicy: McpStartupPolicy;
  private mcpTrustAdmissionRead = false;
  private residencyBlockingWorkCount = 0;
  private readonly residencyBlockingWork = new Set<Promise<unknown>>();
  private ownedWorkClose?: Promise<void>;
  private readonly shutdownController = new AbortController();
  private resourceClose?: Promise<void>;
  private retirement?: Promise<void>;
  private readonly workChanged = new Set<() => void>();
  private registeredMcpToolNames?: string[];
  private readonly offeredMcpTools = new Map<string, string>();
  private mcpServerWaitDeclared = false;
  private readonly mcpPendingToolWaitByResponse = new Map<string, number>();
  private readonly mcpPendingToolWaitExhausted = new Map<string, string>();
  private mcpToolsSignature?: string;
  private subagentPort?: SubagentPort;
  private readonly getAgentDefinitions: GetAgentDefinitions;
  private readonly prepareAgentDefinitions: ReturnType<
    typeof createTurnAgentDefinitions
  >["prepare"];
  private dynamicWorkflowRunPort?: DynamicWorkflowRunPort;
  private modelCatalogPort?: ModelCatalogPort;
  private runtimeTaskRegistry: RuntimeTaskRegistry;
  // 「run 还欠着决定、主代理闲着」的提醒钟；由命令队列的忙 / 闲沿驱动，beginShutdown 停掉。
  private workflowBlockedReminder: WorkflowBlockedReminderClock;
  private subagentStallReminder?: BackgroundSubagentStallClock;
  private branchGeneration = 0;
  private artifactStore?: ToolArtifactStorePort;
  private executionPort?: ExecutionPort;
  private fileSystemPort?: FileSystemPort;
  private imageProcessorPort?: ImageProcessorPort;
  private pdfDocumentPort?: PdfDocumentPort;
  private skillLoadOutcome?: SkillLoadOutcome;
  private workingDirectory: string;
  private workspaceRoot: string;
  private sessionStore?: SessionStorePort;
  private sessionPersisted = false;
  private needsPlanModeExitReminder = false;
  private pendingPreviousRuntimeAgentNotice?: string;
  private transcriptAgentOutputFiles = new Map<string, string>();
  private latestConversationMessageId?: MessageId;
  private latestAssistantMessageId?: MessageId;
  private latestAssistantTurnId?: TurnId;
  private mainTurnCacheHitAggregate: MainTurnCacheHitAggregate = {
    requestCount: 0,
    totalInputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
  };
  private totalTokensBudget: TotalTokensBudgetState = createTotalTokensBudgetState();
  private currentTurnFileChanges: RuntimeTurnFileChangeMap = new Map();
  private lastAssistantCompletedAtMs?: number;
  private autoCompactConsecutiveFailures = 0;
  private runtimeCommandQueue: RuntimeCommandQueue;
  private runtimeCommandDrainActive = false;
  private activeForegroundExecution?: ActiveForegroundExecutionState;
  /** Core's sendQueuedNow dispatch right; lives only in this process, consumed on runtime-command dequeue. */
  private foregroundPromotionLease?: ForegroundPromotionLeaseState;
  private activeTurn?: ActiveTurnSteeringState;
  private activeTurnStartReservation?: ActiveTurnStartReservation;
  private pendingInputSequence = 0;
  /** sendQueuedNow reservation; lives only in this CLI process, preventing duplicate promotion across drains/ends. */
  private pendingInputReservations = new Map<string, string>();
  /** Composer-edit freeze locks; live only inside the current CLI process and are exclusive with reservations. */
  private pendingInputEditLocks = new Map<string, PendingInputEditLock>();
  // v4 setAutoDrain: when false, queued input is not auto-consumed
  // (no continuation on turn-stop, no drain between roundtrips) and held for explicit consumption.
  private queueAutoDrain = true;
  // After a paused queue resumes, the CLI promotes items one by one in projection FIFO. In that window core must not inline-drain on
  // activeTurn.pendingInputs alone, or newly queued input would jump paused items still visible in the projection.
  private queueExternalDrainActive = false;
  private shuttingDown = false;
  private backgroundTaskNotificationsSealed = false;
  private backgroundTaskNotificationSealReason?: "subagent_terminal" | "subagent_cancelled";
  private pendingModelChangeTimeline?: PendingModelChangeTimeline;
  private pendingWorktreeCreation?: import("@zcode/contracts").WorktreeCreationFact;
  private sessionStartHookRan = false;
  private sessionTitleGenerationAttempted = false;
  private agentTelemetry: RuntimeTelemetryFacade;

  constructor(sessionId: SessionId, config: AgentRuntimeConfig, deps: AgentRuntimeDeps) {
    const runtime = this as unknown as AgentRuntimeInternal;
    this.sessionId = sessionId;
    this.turnNumber = 0;
    // 3.12.2: accept legacy from old hosts/internal callers, but this version's Runtime, logs, and subagents use preflight only.
    this.config = {
      ...config,
      modelContextBudgetStrategy: DEFAULT_ZCODE_MODEL_CONTEXT_BUDGET_STRATEGY,
    };
    Object.assign(this.config, resolveExecutionState(config));
    const definitions = createTurnAgentDefinitions(
      deps.getAgentDefinitions ??
        createAgentDefinitionsReader(this.config.subagents?.profiles ?? [], {
          builtInModelSelectionOverrides: this.config.subagents?.builtInModelSelectionOverrides,
        }),
      deps.loadAgentDefinitions,
    );
    // Host 每轮加载的快照会替代启动配置；在统一读取出口补齐 Memory 工具，
    // 避免子 Agent 有持久记忆提示却没有 Write/Edit，也不回写原始配置。
    this.getAgentDefinitions = () =>
      projectPersistentAgentMemoryTools(definitions.get(), this.config.memory);
    this.prepareAgentDefinitions = definitions.prepare;
    this.agentTelemetry = new RuntimeTelemetryFacade({
      agentName: config.agentName,
      causation: deps.agentTelemetryCausation,
      causationMode: deps.agentTelemetryCausationMode,
      parentSessionId: config.parentSessionId,
      port: deps.agentTelemetry,
      sessionId,
      taskType: config.taskType,
    });
    this.permissionService =
      deps.permissionService ?? new PermissionService(defaultPermissionConfig);
    this.permissionBroker = deps.permissionBroker ?? createDenyPermissionBroker();
    this.toolScheduler =
      deps.toolScheduler ??
      new ToolScheduler({
        maxConcurrency: this.config.toolConcurrency?.maxConcurrency,
      });
    this.eventReducer = new EventReducer();
    this.eventStore = deps.eventStore;
    this.sessionStore = deps.sessionStore;
    this.rootTraceContext = deps.traceContext ?? createRootTraceContext({ sessionId });
    this.appVersion = deps.appVersion ?? "0.0.0";
    this.logger = deps.logger?.child({
      ...traceContextToLogContext(this.rootTraceContext),
      module: "core.runtime",
    });
    if (deps.eventSink) {
      this.eventSinks.add(deps.eventSink);
    }
    this.now = deps.now ?? (() => new Date());
    this.isRemoteWorkspace = deps.isRemoteWorkspace ?? (() => false);
    this.modelFactory = deps.modelFactory;
    this.modelIoDir = deps.modelIoDir;
    this.providerRuntimeHeadersPort = deps.providerRuntimeHeadersPort;
    this.readReplyLanguage = deps.readReplyLanguage;
    this.browserControlPort = deps.browserControlPort;
    this.modelRequestAdmission = deps.modelRequestAdmission;
    configureOffPeakRuntime(
      this as unknown as import("./internal.js").AgentRuntimeInternal,
      deps.onOffPeakLifecycleEvent,
    );
    // A missing legacy selection must not block history recovery; do not mint a default model here.
    this.sessionModelSelection =
      config.modelSelection && cloneModelSelection(config.modelSelection);
    // 条目时间与静默提醒的判定读同一个时钟（meta-user-context.md「Silent-turn reminder」）。
    this.messageHistory = new MessageHistoryImpl(() => this.now().getTime());
    this.readFileState = new Map();
    this.memoryRecallState = createMemoryRecallState();
    this.runtimeCommandQueue = createRuntimeCommandQueue();
    this.workingDirectory = config.workingDirectory ?? ".";
    this.contextSourcePort = deps.contextSourcePort;
    this.skillPort = deps.skillPort;
    this.mcpPort = deps.mcpPort;
    this.mcpStartupPolicy = deps.mcpStartupPolicy ?? "blocking";
    this.runtimeTaskRegistry = deps.runtimeTaskRegistry ?? new InMemoryRuntimeTaskRegistry();
    this.runtimeTaskRegistry.setActiveBranchGeneration?.(this.branchGeneration);
    this.workflowBlockedReminder = createWorkflowBlockedReminder(runtime);
    this.subagentStallReminder = createSubagentStallReminder(runtime);
    this.artifactStore = deps.artifactStore;
    this.executionPort = deps.executionPort;
    this.fileSystemPort = deps.fileSystemPort;
    this.imageProcessorPort = deps.imageProcessorPort;
    this.pdfDocumentPort = deps.pdfDocumentPort;
    this.subagentPort = deps.subagentPort ?? runtime.createDefaultSubagentPort(deps);
    this.dynamicWorkflowRunPort = deps.dynamicWorkflowRunPort;
    // Catalog the GUI settings use to resolve subagent models (same port the tool context gets).
    this.modelCatalogPort = deps.modelCatalogPort;
    this.registry = deps.toolRegistry ?? createToolRegistry();
    this.workspaceRoot = this.workingDirectory;
    // Must happen before tool assembly: the gradation gate in registerRuntimeBuiltInTools reads exactly this state.
    this.dynamicWorkflowToolsActivated = resolveInitialDynamicWorkflowToolsActivated(this.config);
    const tooling = initializeRuntimeTooling(runtime, deps, sessionId);
    this.hookRunner = tooling.hookRunner;
    this.workspaceHookAdmission = deps.workspaceHookAdmission;
    this.executor = tooling.executor;

    this.contextBuilder = deps.contextBuilder ?? null;
    if (this.contextBuilder) {
      runtime.initializeMessageHistoryFromContext(this.contextBuilder, this.rootTraceContext);
      this.contextInitialized = true;
    }
    if (deps.mcpPort)
      this.mcpSession = createMcpSession({
        port: deps.mcpPort,
        borrowed: isBorrowedMcpPort(deps.mcpPort),
        configuration: config.mcp,
        source: deps.mcpConfigurationSource,
        catalog: runtime.isRemoteWorkspace() ? undefined : deps.mcpToolCatalogPort,
        connectOptions: {
          // 会话关闭只取消本会话的 MCP 等待与调用，共享连接仍由 pool 与其余 lease 持有。
          signal: this.shutdownSignal,
          oauthAuthorizationTimeoutMs: MCP_SESSION_OAUTH_WAIT_MS,
          trace: this.rootTraceContext,
          workingDirectory: this.workingDirectory,
          workspaceIdentity: config.workspaceIdentity?.toString(),
          ...(config.workspaceKey ? { workspaceKey: config.workspaceKey } : {}),
        },
        logger: this.logger,
        trackStartup: (promise) => runtime.trackResidencyBlockingWork(promise),
      });
    runtime.startMcpStartup(this.rootTraceContext);
  }

  get shutdownSignal(): AbortSignal {
    return this.shutdownController.signal;
  }

  /** 观察原有后台所有者的完成事件；是否空闲仍只由 hasResidencyBlockingWork 判定。 */
  onResidencyWorkChanged(notify: () => void): () => void {
    this.workChanged.add(notify);
    const removeTaskListener = this.runtimeTaskRegistry.subscribe?.(notify);
    const removeEventListener = this.subscribeEvents({ onSessionEvent: notify });
    return () => {
      this.workChanged.delete(notify);
      removeTaskListener?.();
      removeEventListener();
    };
  }

  /** child 不再接收执行，但既有后台工作可以自然结束；释放完成后 owner 才能移除引用。 */
  retire(): Promise<void> {
    this.beginShutdown();
    this.retirement ??= (async () => {
      await this.drainMemoryExtractions(null);
      while (this.residencyBlockingWork.size > 0 || this.hasRunningBackgroundTasks()) {
        // 先订阅再检查/等待，避免 ledger 或 task 恰好归零时丢掉唯一一次通知。
        const changed = Promise.withResolvers<void>();
        const notify = () => changed.resolve();
        const unsubscribe = this.runtimeTaskRegistry.subscribe?.(notify);
        this.workChanged.add(notify);
        try {
          if (this.residencyBlockingWork.size > 0 || this.hasRunningBackgroundTasks())
            await changed.promise;
        } finally {
          unsubscribe?.();
          this.workChanged.delete(notify);
        }
      }
      await this.sessionFeaturesWrite;
      await this.releaseRuntimeResources();
    })();
    return this.retirement;
  }

  /** 强制停止所属工作；与自然释放共用资源关闭 flight，失败只重试仍未释放的资源。 */
  async close(): Promise<void> {
    const work = await Promise.allSettled([this.closeOwnedWork()]);
    const resources = await Promise.allSettled([this.releaseRuntimeResources()]);
    const errors = [...work, ...resources].flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length) throw new AggregateError(errors, "Runtime cleanup failed");
  }

  private releaseRuntimeResources(): Promise<void> {
    this.resourceClose ??= this.closeBrowserSession().catch((error) => {
      this.resourceClose = undefined;
      throw error;
    });
    return this.resourceClose;
  }

  closeOwnedWork(): Promise<void> {
    this.beginShutdown();
    this.stopActiveForegroundExecution({ reason: "session_closed" });
    this.ownedWorkClose ??= (async () => {
      const results = await Promise.allSettled([
        this.subagentPort?.close?.(),
        this.cancelRunningRuntimeBackgroundTasks({ reason: "session_closed" }),
        this.drainMemoryExtractions(null),
      ]);
      // 既有 ledger 还包含 title、MCP startup、工具 part 和 turn 收尾；关闭不能只观察计数。
      while (this.residencyBlockingWork.size > 0) {
        await Promise.allSettled(this.residencyBlockingWork);
      }
      await this.sessionFeaturesWrite;
      const errors = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (errors.length) throw new AggregateError(errors, "Session owned work cleanup failed");
    })().catch((error) => {
      // 子 owner 保留失败句柄；重试必须重新进入它，而不是永久返回旧 rejection。
      this.ownedWorkClose = undefined;
      throw error;
    });
    return this.ownedWorkClose;
  }

  async closeBrowserSession(): Promise<void> {
    this.beginShutdown();
    disposeNodeReplSession(this.sessionId);
    try {
      await this.browserControlPort?.closeSession?.({
        sessionId: this.sessionId,
        traceContext: this.rootTraceContext,
      });
    } catch (error) {
      // Owners close resources in parallel; propagate the failure here so the lifecycle never
      // treats an unreleased browser as safely shut down.
      this.logger?.warn("Browser session cleanup failed", {
        error: error instanceof Error ? error.message : String(error),
        event: "browser.session_cleanup.failed",
      });
      throw error;
    }
  }

  /**
   * child 只借用创建时的范围；不能把继承的配置重新提交给父连接 owner。
   * 只等待范围内仍在连接的 server：修复前每个 child 都等父会话全部 MCP 启动完成，
   * 一个无关的慢 server 会拖住所有 subagent / workflow child。
   * `waitFor` 可比借用范围大（子 agent 的 tools 引用的 server 也要等），借用范围仍只认 scoped。
   */
  async createChildMcpAccess(
    scopedServerNames?: readonly string[],
    deniedServerNames?: ReadonlySet<string>,
    options: { waitFor?: readonly string[] } = {},
  ) {
    const port = this.mcpPort;
    const waitFor = options.waitFor ?? scopedServerNames;
    if (port && waitFor?.length) {
      const snapshot = port.getToolSnapshot();
      await Promise.all(
        waitFor
          .filter((name) => snapshot[name]?.status.status === "connecting")
          .map((name) => port.waitForServer?.(name, { timeoutMs: MCP_CHILD_SERVER_WAIT_MS })),
      );
    }
    const view = this.mcpSession?.read();
    if (!this.mcpPort || !view || view.configuration.enabled === false)
      return {
        config: { enabled: false },
        deps: { mcpPort: undefined },
        snapshot: undefined,
        parentSnapshot: undefined,
      };
    const parentSnapshot = {
      statuses: Object.fromEntries(
        Object.entries(view.servers).map(([name, row]) => [name, row.status]),
      ),
      tools: view.tools.filter((tool) => !tool.catalogOnly),
    };
    const borrowed = createBorrowedSubagentMcpAccess(
      this.mcpPort,
      parentSnapshot,
      scopedServerNames,
      deniedServerNames,
    );
    return {
      config: {
        ...view.configuration,
        // 未提供配置表示借用外部端口；转成空 map 会误撤销其已有目录。
        servers:
          view.configuration.servers === undefined
            ? undefined
            : Object.fromEntries(
                Object.entries(view.configuration.servers).filter(
                  ([name]) => borrowed.snapshot.statuses[name]?.status === "connected",
                ),
              ),
      },
      // 借用端口自带标记，child runtime 据此跳过配置订阅与连接生命周期。
      deps: { mcpPort: borrowed.port },
      snapshot: borrowed.snapshot,
      parentSnapshot,
    };
  }

  beginShutdown(): void {
    // ExecutionPort.close() settles background Bash as cancelled; if the teardown terminal event were allowed to
    // wake the model, it would race the session store closing right after.
    this.shuttingDown = true;
    this.shutdownController.abort(new Error("Session runtime closed"));
    this.mcpSession?.close();
    // Same reasoning: the session is closing, so reminder timers must not fire another turn.
    this.workflowBlockedReminder.stop();
    this.subagentStallReminder?.dispose();
    // The process outlives a single closed session,
    // so this runtime's Extraction must be terminated, not merely abandoned after a timeout.
    this.memoryExtractionScheduler?.shutdown();
    this.memoryRecallPrefetch?.abortController.abort();
  }
}

export interface AgentRuntime {
  lastPermissionGrantId?: string;
  retire(): Promise<void>;
  close(): Promise<void>;
  beginShutdown(): void;
  closeBrowserSession(): Promise<void>;
  closeOwnedWork(): Promise<void>;
  updateConfig(patch: Pick<AgentRuntimeConfig, "mode" | "planEnabled" | "outputStyle">): void;
  initializeSessionShellEnvironmentIfNeeded(
    selection: ExecutionShellSelection | (() => ExecutionShellSelection),
  ): boolean;
  getSessionShellSelection(): ExecutionShellSelection | undefined;
  getMode(): CollaborationMode;
  getPlanEnabled(): boolean;
  grantPermissionMode(
    interactionId: string,
    mode: "guarded" | "yolo",
    signal?: AbortSignal,
  ): Promise<string>;
  setExecutionState(
    input: { mode?: string; planEnabled?: boolean },
    traceContext?: TraceContext,
  ): Promise<void>;
  getSessionModelSelection(): ModelSelection | undefined;
  setSessionModelSelection(selection: ModelSelection | undefined): void;
  getProjectId(): ProjectId;
  ensureSessionPersistedForExternalActivity(
    input: string,
    options?: { traceContext?: TraceContext },
  ): Promise<void>;
  maybeStartSessionTitleGenerationFromExternalInput(
    input: string,
    options?: { goalSummaryTargetID?: string; traceContext?: TraceContext },
  ): void;
  /** renameSession: explicit user rename (titleSource=custom, emits SessionTitleUpdated). */
  setCustomSessionTitle(input: { title: string; traceContext: TraceContext }): Promise<void>;
  maybeStartGoalSummaryTitleGeneration(
    input: string,
    targetID: string,
    options?: { traceContext?: TraceContext },
  ): boolean;
  recordExternalUserPrompt(
    input: string,
    options?: {
      goalSummaryTargetID?: string;
      traceContext?: TraceContext;
      intent?: TurnInputIntentMetadata;
    },
  ): Promise<MessageId>;
  recordPendingModelChange(input: {
    fromModel?: ModelSelection;
    fromModelLabel?: string;
    toModel: ModelSelection;
    toModelLabel: string;
  }): void;
  /**
   * 受管 worktree 新建会话：记录 "已创建 worktree"，首轮持久化会话后、TurnStarted 之前
   * 写成 timeline part 并发出 WorktreeCreated（docs/git/worktree.md §6.6.4）。只记录一次。
   */
  recordPendingWorktreeCreation(fact: import("@zcode/contracts").WorktreeCreationFact): void;
  getActiveTurnInfo(): ActiveTurnInfo | undefined;
  admitPrompt(
    input: string,
    attachments?: TurnState["attachments"],
    options?: PromptAdmissionOptions,
  ): Promise<PromptAdmissionReceipt>;
  /** Authoritative runtime-busy facts for the session pool, including queue/drain/reservation. */
  hasActiveOrQueuedTurnWork(): boolean;
  /** Authoritative background Bash/Agent/Workflow running facts for the session pool. */
  hasRunningBackgroundTasks(): boolean;
  /**
   * The sole runtime owned-work aggregate consumed by the session pool.
   * Covers foreground/queued, registry background tasks, detached sidecars, and memory work.
   */
  hasResidencyBlockingWork(): boolean;
  /**
   * Register runtime-owned work that outlives the current synchronous stack; the count increments in **this sync slice** and releases in the promise's
   * finally (impl in runtime/methods/residency.ts).
   *
   * Exposed here because sidecars outside the runtime register through the same gate: the dwf engine runs in the session App and
   * never enters the runtime task registry, which once let idle-pooling close a session mid-flight.
   * New sidecars register here, never as another guess in bootstrap.
   */
  trackResidencyBlockingWork<T>(work: Promise<T>): Promise<T>;
  /**
   * Whether the session has landed in a persisted store. The recorded draft (deferred) verdict takes this as fact: any
   * first-persistence path (first input, external activity, hub-started priming turn) moves the session out of draft.
   */
  isSessionPersisted(): boolean;
  getActiveForegroundExecutionId(): string | undefined;
  acquireForegroundPromotionLease(options: {
    leaseId: string;
    mode: ForegroundPromotionLeaseMode;
    promotedInputId: string;
  }): AcquireForegroundPromotionLeaseResult;
  releaseForegroundPromotionLease(leaseId: string): boolean;
  enqueueDeferredInput(input: string | TurnSteerInput): Promise<TurnSteerResult>;
  steerTurn(input: string | TurnSteerInput): Promise<TurnSteerResult>;
  /** v4 queue single-item delete: remove one queued input of the active turn by pendingInputId. */
  removePendingInputById(options: {
    pendingInputId: string;
    reason: "user_removed" | "promoted";
    reservationId?: string;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  reservePendingInputById(options: {
    pendingInputId: string;
    reservationId: string;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  markPendingInputPromoting(options: {
    pendingInputId: string;
    reservationId: string;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  releasePendingInputReservation(options: {
    pendingInputId: string;
    reservationId: string;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  /** v4 queue single-item edit: replace a queued input's text by pendingInputId, in place, releasing its edit lock. */
  editPendingInputById(options: EditPendingInputOptions & { traceContext?: TraceContext }): Promise<
    EditPendingInputResult
  >;
  /** Composer-edit freeze: applies only to queued items neither reserved nor locked by another editor. */
  lockPendingInputEdit(options: {
    pendingInputId: string;
    editLock: PendingInputEditLock;
    traceContext?: TraceContext;
  }): Promise<LockPendingInputEditResult>;
  /** Releases the edit lock (initiator cancel, refresh self-healing, or manual release from any end); false when absent. */
  releasePendingInputEdit(options: {
    pendingInputId: string;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  getPendingInputEditLock(pendingInputId: string): PendingInputEditLock | undefined;
  /** v4 queue reorder: move pendingInputId before beforePendingInputId (null = tail). */
  reorderPendingInput(options: {
    pendingInputId: string;
    beforePendingInputId: string | null;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  /**
   * v4 heldQueueDisposition=clearQueueAndSend executor:
   * clear every queued input (active-turn memory items + held projection remnants); returns the dropped count.
   */
  clearAllPendingInputs(traceContext: TraceContext): Promise<number>;
  /** v4 setAutoDrain: flip the queue autoDrain authorization bit (session-level). */
  setQueueAutoDrain(options: { autoDrain: boolean; traceContext?: TraceContext }): Promise<void>;
  /** The paused queue's outer FIFO is drained; resume inline draining of the running queue. */
  completeExternalQueueDrain(): void;
  /** v4 setFollowupMode: flip the followup routing mode (queue/guide, session-level). */
  setFollowupMode(options: { mode: "queue" | "guide"; traceContext?: TraceContext }): Promise<void>;
  /** v4 switchModelConfig: after a model change, emit the backfilled ModelSelected (config/marker projection). */
  emitModelSelected(options: {
    modelSelection: ModelSelection;
    model?: Model;
    effectiveReasoningLevel?: string;
    previousModelSelection?: ModelSelection | null;
    origin?: ModelSelectionOrigin;
    supportedThoughtLevels?: readonly string[];
    traceContext?: TraceContext;
  }): Promise<void>;
  /** v4 switchCollaborationMode: after a mode switch, emit the backfilled SessionModeChanged (config.mode projection). */
  emitModeChanged(options: {
    mode: CollaborationMode;
    previousMode: CollaborationMode;
    traceContext: TraceContext;
  }): Promise<void>;
  getToolRegistry(): ToolRegistry;
  /**
   * Lets getTools recompute after external registry rewrites. Its only consumer is the dwf driver's submit-profile runtime guard:
   * on a static-profile/ask mismatch it swaps the typed submit_result back to the generic declaration —
   * same registry, so a non-invalidated cache would keep sending the stale declaration to the model.
   */
  invalidateToolCache(): void;
  getToolExecutor(): ToolExecutor;
  subscribeEvents(sink: SessionEventSink): () => void;
  /**
   * context 组成（docs/design/v2/model/context-composition.md）：有效的请求组成且模型相同时返回它，
   * 否则按所查模型预演下一个请求。预演不落库、不写历史；没有可用模型时为 null。
   */
  getContextComposition(
    input?: import("./context-composition/query.js").ContextCompositionQuery,
  ): Promise<import("./context-composition/state.js").ContextCompositionMeasurement | null>;
  /** 组成变更时同步调用；合并与修订号由订阅方（bootstrap tracker）负责。 */
  subscribeContextCompositionChanged(
    listener: import("./context-composition/state.js").ContextCompositionChangeListener,
  ): () => void;
  /** 会话外部改了会影响组成的状态（换模型）：最近一次请求组成作废并通知。 */
  markContextCompositionChanged(): void;
  /** Bootstrap-owned lifecycle producers append only validated session events through this durable path. */
  appendEvent(event: SessionEvent, traceContext: TraceContext): Promise<void>;
  /**
   * External-child seam (1): hand this runtime's session event store to children constructed outside the class,
   * for sharing (per subagent.ts's `eventStore: this.eventStore`). Rationale:
   * the implementation comment in methods/config.ts.
   */
  getSessionEventStore(): SessionEventStorePort;
  /**
   * External-child seam (2): fan the child session's raw events out to this runtime's external sink set
   * (child sessionId preserved; notify-only, no append). **It must be installed as the child's
   * deps.eventSink during child construction** — rationale in the methods/config.ts comment.
   */
  notifyExternalChildSessionEvent(input: {
    childSessionId: SessionId;
    event: SessionEvent;
    traceContext?: TraceContext;
    /**
     * The child runtime's interaction owner (the same instance as `createChildClientPorts`). When present, interaction events
     * (PermissionRequested / Resolved / Denied) are mirrored into this session as well, so the confirm dialog can appear in the parent UI.
     */
    interactionOrigin?: ChildClientPortsContext;
  }): Promise<void>;
  /**
   * External-child seam (3): mint the child's outward-interaction ports (permission broker +
   * provider runtime headers), bound to this runtime's client-routing identity. A child constructed outside the class
   * **must** take both ports here, never straight from appOptions — rationale in the methods/config.ts comment.
   */
  createChildClientPorts(context: ChildClientPortsContext): ClientFacingPorts;
  getContextBuilder(): ContextBuilder;
  /** Session Skill snapshot for the Composer; frozen per runtime, rediscovered after a rebuild. */
  getSkillCatalog(traceContext: TraceContext): Promise<SkillLoadOutcome>;
  resumeFromStore(options?: ResumeSessionOptions): Promise<ResumeSessionResult>;
  recordTargetChanged(input: TargetChangedPayload & { traceContext: TraceContext }): Promise<void>;
  recordUserInputAutoResolutionUpdate(
    input: UserInputAutoResolutionUpdatedPayload & { traceContext?: TraceContext },
  ): Promise<void>;
  /** Out-of-turn appends of workflow-run progress (source events live in bootstrap's run service). */
  recordDynamicWorkflowRunProgress(
    input: DynamicWorkflowRunProgressPayload & { traceContext?: TraceContext },
  ): Promise<void>;
  /** Tracking re-arm for a resumed dwf run (registry entry + started event + waiter + settlement notify). */
  /**
   * Registers the ten workflow tools for onDemand sessions (docs/dynamic-workflow/launch.md "On demand: activation").
   * No-op returning false once activated. Triggers: `/workflow` invocation, GUI Resume / settings / direct launch, cold restore.
   */
  activateDynamicWorkflowTools(input: {
    source: DynamicWorkflowActivationSource;
    traceContext?: TraceContext;
  }): Promise<boolean>;
  /**
   * 记录本会话用过一项能力（docs/design/v2/model/session-features-header.md）。只增不减，
   * 已有时 no-op 返回 false；此后的模型请求在 `x-zcode-session-features` 中带上它。
   */
  recordSessionFeature(input: {
    feature: ModelRequestSessionFeature;
    traceContext?: TraceContext;
  }): boolean;
  trackResumedDynamicWorkflowRun(input: {
    runId: string;
    toolCallId?: string;
    name?: string;
    traceContext?: TraceContext;
  }): Promise<void>;
  /**
   * Hub-start a saved workflow: parse + validate + compile;
   * if clean, submit-start the run, land the controlOnly priming turn, register background tracking. The implementation behind
   * the app.startSavedWorkflow capability (registered when the port is present).
   */
  startSavedWorkflowRun(input: {
    name: string;
    scope?: SavedWorkflowScope;
    args?: Record<string, unknown>;
    traceContext?: TraceContext;
  }): Promise<StartSavedWorkflowRunResult>;
  /**
   * GUI settings amending a run's subagent models and concurrency cap: amend a new run from the same script, register tracking, queue the settings turn.
   * The implementation behind the app.amendWorkflowRunSettings capability.
   */
  amendWorkflowRunSettings(
    input: AmendWorkflowRunSettingsInput,
  ): Promise<AmendWorkflowRunSettingsResult>;
  recordGoalStateChangeReminder(input: {
    text: string;
    traceContext?: TraceContext;
  }): Promise<void>;
  continueActiveTargetIfIdle(options?: {
    abortSignal?: AbortSignal;
    inputId?: string;
    intent?: TurnInputIntentMetadata;
    traceContext?: TraceContext;
    verifyBeforeContinue?: boolean;
  }): Promise<TurnResult | null>;
  continueActiveTargetLoop(options: ContinueActiveTargetLoopOptions): Promise<TurnResult | null>;
  setMissionContinuationSessionMode(input: { enabled: boolean }): void;
  stopActiveForegroundExecution(
    options?: StopActiveForegroundExecutionOptions,
  ): StopActiveForegroundExecutionResult;
  activatePausedTargetAfterResume(traceContext: TraceContext): Promise<SessionGoal | null>;
  executeTurn(
    input: string,
    attachments?: TurnState["attachments"],
    options?: ExecuteTurnOptions,
  ): Promise<TurnResult>;
  scheduleTools(toolCalls: ToolCall[]): Promise<ToolSchedule>;
  executeTools(
    toolCalls: ToolCall[],
    schedule: ToolSchedule,
    options?: ExecuteToolsOptions,
  ): Promise<ExecuteToolsResult>;
  emitPermissionRequest(toolCallId: ToolCallId, toolName: string, riskLevel: string): Promise<void>;
  resolvePermission(toolCallId: ToolCallId, decision: PermissionDecisionResult): Promise<void>;
  getPendingPermissionRequests(): PermissionBrokerRequest[];
  getProjection(): Promise<SessionProjection>;
  readBackgroundBashOutput(workId: string, sessionId?: string): Promise<BackgroundBashOutputResult>;
  cancelBackgroundTask(
    taskId: string,
    options?: { traceContext?: TraceContext },
  ): Promise<BackgroundTaskCancelResult>;
  stopBackgroundTask(
    taskId: string,
    options: RuntimeBackgroundStopOptions,
  ): Promise<RuntimeBackgroundStopResult>;
  cancelRunningRuntimeBackgroundTasks(input: {
    reason: "subagent_cancelled" | "session_closed";
    traceContext?: TraceContext;
  }): Promise<void>;
  sealBackgroundTaskNotifications(input: {
    reason: "subagent_terminal" | "subagent_cancelled";
    traceContext?: TraceContext;
  }): void;
  getSessionId(): SessionId;
  listWorkspaceCheckpoints(options?: { limit?: number }): Promise<WorkspaceCheckpointSummary[]>;
  forkWorkspaceFromCheckpoint(options?: {
    abortSignal?: AbortSignal;
    forkedSessionId?: SessionId;
    targetCheckpointId?: string;
    targetMessageId?: MessageId;
    traceContext?: TraceContext;
  }): Promise<WorkspaceForkResult>;
  forkStableConversationAtMessage(
    options: StableConversationForkOptions,
  ): Promise<WorkspaceForkResult>;
  createSelectionSideConversation(
    options: SelectionSideChatCreateOptions,
  ): Promise<WorkspaceForkResult>;
  forkConversationBeforeMessage(
    options: ConversationBeforeInputForkOptions,
  ): Promise<WorkspaceForkResult>;
  /**
   * The same-session branch-cut primitive behind conversation edit/retry.
   *
   * This entry deliberately bypasses the executeTurn command queue: composed-file rewind calls it inside the file transaction's
   * commit gate; queueing another /rewind would make the current edit wait on its own queue release.
   */
  rewindConversationToMessage(options: {
    abortSignal?: AbortSignal;
    events: SessionEvent[];
    targetMessageId: MessageId;
    traceContext: TraceContext;
  }): Promise<ConversationRewindResult>;
  previewWorkspaceFileRewind(options?: {
    abortSignal?: AbortSignal;
    targetCheckpointId?: string;
    targetMessageId?: MessageId;
    targetMessageIds?: MessageId[];
    targetTurnId?: TurnId;
    traceContext?: TraceContext;
  }): Promise<WorkspaceFileRewindPreview>;
  applyWorkspaceFileRewind(options?: {
    abortSignal?: AbortSignal;
    targetCheckpointId?: string;
    targetMessageId?: MessageId;
    targetMessageIds?: MessageId[];
    targetTurnId?: TurnId;
    traceContext?: TraceContext;
    commitAfterApply?: () => Promise<void>;
  }): Promise<WorkspaceFileRewindApplyResult>;
  sampleModel(
    input: import("./methods/sample-model.js").SampleModelInput,
    options: { abortSignal: AbortSignal; traceContext?: TraceContext },
  ): Promise<import("@zcode/shared/mcp-apps").McpAppsSamplingResult>;
  generateWorkspaceText(
    input: WorkspaceGenerateTextInput,
    options?: { abortSignal?: AbortSignal; traceContext?: TraceContext },
  ): Promise<WorkspaceGenerateTextResult>;
  testModelConnectivity(
    input: ModelConnectivityTestInput,
    options?: { abortSignal?: AbortSignal; traceContext?: TraceContext },
  ): Promise<void>;
  isProjectMemoryEnabled(): boolean;
  /** Default wait is 60s at most; null waits out every scheduled extraction with no drain deadline. */
  drainMemoryExtractions(timeoutMs?: number | null): Promise<void>;
}

installAgentRuntimeMethods(AgentRuntime);
