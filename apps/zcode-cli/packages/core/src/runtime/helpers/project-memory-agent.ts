import type {
  ExecutableToolCall,
  ExecutionShellSelection,
  Model,
  ModelToolContract,
  ToolCall,
  ToolExecutionResult,
  TraceContext,
} from "../deps.js";
import type { AgentTelemetryCausation, ModelApiOperation } from "@zcode/contracts";
import {
  PermissionService,
  createDenyPermissionBroker,
  createToolExecutor,
  defaultPermissionConfig,
  traceContextToLogContext,
} from "../deps.js";
import type { RuntimeMessageEntry } from "../../agent/message-history.js";
import type { ReadFileStateMap } from "../../tool/types.js";
import type { AgentRuntimeInternal } from "../internal.js";
import { getSessionShellSelectionFromConfig } from "../methods/session-shell-environment.js";
import { scheduleTools } from "../methods/tools.js";
import { prepareRuntimeProviderRequest } from "./runtime-provider-request-messages.js";
import { createRefreshRuntimeHeadersBeforeModelAttempt } from "../methods/model-runtime-headers.js";
import { createRuntimeModel, withModelInvocationContext } from "../methods/runtime-model.js";

export interface ProjectMemoryAgentContext {
  /** Memory executor 执行 Bash 的 shell；工具策略按同一份判定，两边不能各读一次。 */
  bashShellSelection: ExecutionShellSelection | undefined;
  causation?: AgentTelemetryCausation;
  memoryRoot: string;
  providerEntries: readonly RuntimeMessageEntry[];
  midConversationSystem: AgentRuntimeInternal["config"]["midConversationSystem"];
  model: Model;
  operation: ModelApiOperation;
  readFileState: ReadFileStateMap;
  tools: readonly ModelToolContract[];
  traceContext: TraceContext;
  workingDirectory: string;
  workspaceRoot: string;
}

export function captureProjectMemoryAgentContext(
  runtime: AgentRuntimeInternal,
  input: {
    memoryRoot: string;
    /** Extraction inherits the Turn Model that produced the work. */
    model?: Model;
    operation: ModelApiOperation;
    traceContext: TraceContext;
  },
): ProjectMemoryAgentContext {
  const baseModel =
    input.model ??
    createRuntimeModel(runtime, {
      selection: runtime.getSessionModelSelection(),
    });
  const model = withModelInvocationContext(baseModel, (request) => ({
    // Extraction consumes the transcript; do not write its own requests into the same model-io dir,
    // or the background path occupies rollout slots and feeds back into later extractions.
    metadata: {
      ...traceContextToLogContext(input.traceContext),
      querySource: input.operation,
      skipTranscript: true,
    },
    modelCall: { operation: input.operation },
    refreshRuntimeHeadersBeforeAttempt: createRefreshRuntimeHeadersBeforeModelAttempt(runtime, {
      abortSignal: request.abortSignal,
      model,
      traceContext: input.traceContext,
    }),
    traceContext: input.traceContext,
  }));
  return {
    bashShellSelection: getSessionShellSelectionFromConfig(runtime.config),
    causation: runtime.agentTelemetry.captureCausation(),
    memoryRoot: input.memoryRoot,
    // Extraction consumes this shallow member snapshot across async boundaries; it relies on RuntimeMessageEntry
    // staying immutable inside MessageHistory. Later changes append, replace wholly, or copy-on-write;
    // never mutate shared entry/message/content in place, or scheduled Memory context gets polluted.
    providerEntries: [...runtime.messageHistory.borrowReadOnlyRuntimeEntries()],
    midConversationSystem: runtime.config.midConversationSystem,
    model,
    operation: input.operation,
    readFileState: new Map(runtime.readFileState),
    // Memory 的既有执行策略不允许 ToolSearch；历史引用只在此请求投影中降级。
    tools: runtime
      .getTools(model)
      .filter((tool) => tool.name !== "ToolSearch")
      .map((tool) => ({ ...tool })),
    traceContext: input.traceContext,
    workingDirectory: runtime.workingDirectory,
    workspaceRoot: runtime.workspaceRoot,
  };
}

/** Memory Agent 的初始 entries：Main 的 provider entries 加 prompt。 */
export function projectMemoryAgentEntries(
  context: ProjectMemoryAgentContext,
  prompt: string,
): RuntimeMessageEntry[] {
  // 与 prepareRuntimeProviderRequest 追加 prompt 的形态相同，第一轮请求逐字节不变。
  return [...context.providerEntries, { message: { role: "user", content: prompt } }];
}

/** 用 Main 的渲染器从 entries 生成 Memory 请求（MCS、并入 tool_result、ToolSearch 暴露、cache control）。 */
export function renderProjectMemoryAgentRequest(
  context: ProjectMemoryAgentContext,
  entries: readonly RuntimeMessageEntry[],
) {
  return prepareRuntimeProviderRequest(
    {
      config: { midConversationSystem: context.midConversationSystem },
    },
    {
      applyCacheControl: true,
      entries,
      model: context.model,
      tools: context.tools,
    },
  ).request;
}

/** Memory Agent 的工具按 Main 的调度执行：concurrentSafe 的并行，其余按顺序。 */
export function createProjectMemoryAgentToolRunner(
  runtime: AgentRuntimeInternal,
  context: ProjectMemoryAgentContext,
) {
  const executor = createProjectMemoryAgentToolExecutor(runtime, context);
  return async (
    toolCalls: ExecutableToolCall[],
    options: { abortSignal?: AbortSignal },
  ): Promise<ToolExecutionResult[]> => {
    const schedule = await scheduleTools.call(runtime, toolCalls as ToolCall[]);
    const run = executor.executeSchedule(toolCalls, schedule, {
      signal: options.abortSignal,
      traceContext: context.traceContext,
    });
    for (;;) {
      const next = await run.next();
      if (next.done) return next.value;
    }
  };
}

function createProjectMemoryAgentToolExecutor(
  runtime: AgentRuntimeInternal,
  context: ProjectMemoryAgentContext,
) {
  return createToolExecutor({
    artifactStore: runtime.artifactStore,
    emitEvent: async () => {},
    executionPort: runtime.executionPort,
    fileSystemPort: runtime.fileSystemPort,
    getBashShellSelection: () => context.bashShellSelection,
    getMode: () => "yolo",
    getMemoryRoot: () => context.memoryRoot,
    getWorkingDirectory: () => context.workingDirectory,
    getWorkspaceRoot: () => context.workspaceRoot,
    imageProcessorPort: runtime.imageProcessorPort,
    pdfDocumentPort: runtime.pdfDocumentPort,
    maxConcurrency: runtime.config.toolConcurrency?.maxConcurrency,
    model: context.model,
    permissionBroker: createDenyPermissionBroker(),
    permissionService: new PermissionService(defaultPermissionConfig),
    // The memory agent must inherit the main agent's completed Reads; otherwise the provider context claims files are read
    // while the Edit boundary rejects them, diverging from the baseline's cloned tool context.
    readFileState: new Map(context.readFileState),
    registry: runtime.registry,
    runtimeScope: "main",
    sessionId: runtime.sessionId,
    sessionStore: runtime.sessionStore,
    skillPort: runtime.skillPort,
    traceContext: context.traceContext,
  });
}
