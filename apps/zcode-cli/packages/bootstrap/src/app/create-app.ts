import { createWorkspaceMcpTrust } from "../workspace-mcp-trust/index.js";
import { createAppMcpConfigurationSource } from "./dynamic-mcp-config.js";
import { createAppSkillPort } from "./dynamic-skill-catalog.js";
import { subagentProfilesFromSnapshot } from "../runtime-subagents/index.js";
import { CliDefaultSelection } from "./cli-default-selection.js";
import {
  createCliSessionControlRuntime,
  type CliSessionControlRuntime,
} from "../cli-session-control/index.js";
import type { SessionControlBinding } from "@zcode/core/session-control";
import { isAbsolute, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  createInMemorySessionEventStore,
  createNodeToolArtifactStore,
} from "@zcode/adapters/storage";
import { createNodeLoggerFactory } from "@zcode/adapters/logging";
import {
  createConfigWithPluginMigrations,
  resolvePath,
  resolveWorkspaceHookTrustIdentityForWorkspace,
} from "@zcode/adapters/config";
import {
  createNodeExecutionAdapter,
  resolveEffectiveBashShellSelection,
} from "@zcode/adapters/exec";
import { createNodeFileSystemAdapter } from "@zcode/adapters/fs";
import { createNodeWebFetchHttpClientAdapter } from "@zcode/adapters/http";
import { createJimpImageProcessorAdapter } from "@zcode/adapters/image";
import { createPopplerPdfDocumentAdapter } from "@zcode/adapters/pdf";
import { createNodeSessionMailboxAdapter } from "@zcode/adapters/mailbox";
import { createNodeContextSourceAdapter } from "@zcode/adapters/context";
import { createMcpAdapter } from "@zcode/adapters/mcp";
import {
  AgentRuntime,
  normalizeAgentProfiles,
  PermissionService,
  buildPluginReferenceCatalog,
  writeWorkflowDraft,
  type AmendWorkflowRunSettingsInput,
  type ResumeSessionResult,
} from "@zcode/core";
import { createModelTelemetry } from "@zcode/telemetry";
import {
  createRootTraceContext,
  ModelRequestSessionFeature,
  traceContextToLogContext,
  type TraceContext,
  type SessionId,
  createSessionId,
  createSessionEvent,
  SessionEventType,
  type ExecutionShellSelection,
  type MessageId,
} from "@zcode/contracts";
import { isRemoteWorkspaceIdentity, resolveZCodeRuntimeEnv } from "@zcode/shared";
import {
  ZCODE_ATTACHMENT_FAULT_CODES,
  ZCodeAttachmentFaultError,
} from "@zcode/shared/zcode-protocol-v4";

import { createModelAdapter } from "../model-factory.js";
import { StartupTimer, startupNow } from "../startup-logging.js";
import { scheduleStartupLogRetentionCleanup } from "../log-retention.js";
import type {
  PrepareUserExecutionBoundary,
  ResumeOptions,
  ZCodeApp,
  ZCodeAppOptions,
} from "./types.js";
import {
  createConfigCliOverrides,
  isMessageEnabled,
  resolveEffectiveLocale,
  resolveEffectiveConfigResult,
} from "./app-config-options.js";
import {
  getCliStorageRoot,
  getModelIoDir,
  getSubagentOutputRootDir,
  projectIdFromDirectory,
} from "./paths.js";
import {
  asInputHistoryStore,
  asLocalSettingStore,
  openStartupSessionStore,
  readProjectPermissionMode,
  readSessionModelSelection,
} from "./session-store.js";
import { createWorkflowFacade } from "./workflow-facade.js";
import { createInputFacade } from "./input-facade.js";
import { createPluginFacadeForApp } from "./plugin-facade.js";
import { resolvePluginRuntimeFeatures } from "./plugin-runtime-features.js";
import { OFFICIAL_VISUALIZE_PLUGIN_ID } from "./official-plugin-definitions.js";
import { createSessionFacade } from "./session-facade.js";
import { resolveAppRuntimeConfig, runtimeConfigLogContext } from "./runtime-config.js";
import { resolveBundledSkillRoots } from "./bundled-skills.js";
import { resolveMcpNodeFallbackProvider } from "./mcp-node-fallback.js";
import { createWorkspaceHookRuntimeSecurity } from "./workspace-hook-trust.js";
import { createScriptWorkflowBridge } from "./script-workflow-methods.js";
import {
  createDynamicWorkflowRunService,
  isDynamicWorkflowTaskLinkStore,
  resolveDynamicWorkflowJournalStore,
} from "./dynamic-workflow-run-service.js";
import { getWorkflowConcurrencyGovernor } from "./workflow-concurrency-governor.js";
import { createDynamicWorkflowSnippetService } from "./dynamic-workflow-snippet-service.js";
import { createModelCatalogPort } from "./model-catalog-port.js";
import { createDynamicWorkflowRunProgressSink } from "./dynamic-workflow-run-progress-sink.js";
import { createScriptWorkflowAgentRuntime } from "./script-workflow-child-runtime.js";
import { workflowActorModelPolicy } from "./workflow-actor-model.js";
import {
  workflowActorInteractionDescription,
  workflowActorPermissionPolicy,
} from "./workflow-actor-permission.js";
import { startWorkflowQuotaAutoResume } from "./dynamic-workflow-quota-resume.js";
import { workflowActorToolPolicy } from "./workflow-actor-tools.js";
import {
  createNodeReplBrowserBroker,
  type NodeReplBrowserBroker,
} from "./node-repl-browser-broker.js";
import { resolveBuiltInNodeReplMcpServers } from "./built-in-node-repl.js";
import { resolveZCodeCustomCommandPrompt } from "../custom-command-prompt.js";
import { resolveZCodeBuiltinPromptCommandInvocation } from "../builtin-prompt-command.js";
import { BUILTIN_WORKFLOW_COMMAND_NAME } from "../builtin-workflow-command.js";
import {
  loadPluginAgentTemplates,
  resolvePluginAgentProfiles,
  loadZCodeAgentProfiles,
} from "../subagents.js";
import { createRuntimeAiSdkModelExecutionConfig } from "../model-config.js";
import { withOfficialCommandEnv } from "../official-command-endpoint/index.js";
import { ApiProviderModelRuntime } from "./provider-registry-model-runtime.js";
import {
  completeAppStartup,
  debugRuntimeConfigResolved,
  markConfigurationLoaded,
  markMcpAdapterInitialized,
  markRuntimeConstructed,
  markStorageAdaptersInitialized,
  resolveStartupPlugins,
  startAppStartup,
} from "./startup-marks.js";

function decodePromptAttachmentDataUrl(
  content: string,
  fallbackMime: string,
  maxBytes: number,
): { bytes: Uint8Array; mediaType: string } {
  const commaIndex = content.indexOf(",");
  const headerParts =
    content.slice(0, "data:".length).toLowerCase() === "data:" && commaIndex >= 0
      ? content.slice("data:".length, commaIndex).split(";")
      : [];
  const mediaType = (headerParts.shift()?.trim() || fallbackMime).split(";", 1)[0]!.toLowerCase();
  const payload = commaIndex >= 0 ? content.slice(commaIndex + 1) : "";
  if (
    headerParts.at(-1)?.trim().toLowerCase() !== "base64" ||
    !/^[A-Za-z0-9+/]*={0,2}$/u.test(payload) ||
    payload.length % 4 !== 0
  ) {
    throw new Error("fault.attachment.previewArtifactInvalid");
  }
  if (
    !mediaType.startsWith("image/") &&
    !mediaType.startsWith("video/") &&
    mediaType !== "application/pdf" &&
    // Root cause: text materials reuse the upload artifact path, but the legacy data-URL decoder accepted media only, rejecting legitimate previews twice.
    !(
      mediaType === "text/plain" &&
      fallbackMime.split(";", 1)[0]?.trim().toLowerCase() === "text/plain"
    )
  ) {
    throw new Error("fault.attachment.previewNotMedia");
  }
  const bytes = Buffer.from(payload, "base64");
  if (bytes.byteLength > maxBytes) {
    throw new Error("fault.attachment.previewTooLarge");
  }
  return { bytes, mediaType };
}

export async function createZCodeApp(options: ZCodeAppOptions): Promise<ZCodeApp> {
  if (!options?.providerRegistry) {
    throw new Error("createZCodeApp requires a Provider Registry");
  }
  const startupStartedAt = startupNow();
  const appVersion = options.version ?? "0.0.0";
  const sessionId = options.sessionId ?? createSessionId();
  const traceContext = options.traceContext ?? createRootTraceContext({ sessionId });
  const workingDirectory = resolve(options.runtimeConfig?.workingDirectory ?? process.cwd());
  // Hook Trust identity（D23）：受管 worktree 归一为源仓库路径，snapshot 与 Trust record 共用该键。
  // createConfig 是同步函数，resolver 要异步读取 .git 链接，所以在这里先算好再传入。
  const workspaceHookTrustIdentity = await resolveWorkspaceHookTrustIdentityForWorkspace({
    workspacePath: workingDirectory,
    ...(options.runtimeConfig?.memory?.workspaceIdentity?.trim()
      ? { workspaceIdentity: options.runtimeConfig.memory.workspaceIdentity.trim() }
      : {}),
    ...(options.env ? { env: options.env } : {}),
  });
  const configResult = resolveEffectiveConfigResult(
    await createConfigWithPluginMigrations({
      env: options.env,
      projectConfigPath: options.projectConfigPath,
      workingDirectory,
      workspaceIdentity: options.runtimeConfig?.memory?.workspaceIdentity,
      workspaceHookTrustIdentity,
      skipUserConfig: options.skipUserConfig,
      userConfigPath: options.userConfigPath,
      cliOverrides: createConfigCliOverrides(options),
    }),
    options,
  );
  const loggerFactory = options.loggerFactory ?? createNodeLoggerFactory({ env: options.env });
  const logger = loggerFactory.createLogger("zcode").child({
    ...traceContextToLogContext(traceContext),
    module: "bootstrap",
  });
  const startupTimer = new StartupTimer(
    logger,
    {
      ...traceContextToLogContext(traceContext),
      module: "bootstrap",
      startupKind: "zcode_app",
    },
    startupStartedAt,
  );
  startAppStartup({
    hasInjectedModelAdapter: options.modelAdapter !== undefined,
    resume: options.resume === true,
    startupTimer,
  });
  markConfigurationLoaded({
    configResult,
    startupTimer,
  });
  const modelLogger = loggerFactory.createLogger("zcode").child({
    ...traceContextToLogContext(traceContext),
    module: "adapters.model",
  });
  const modelTelemetry = createModelTelemetry({
    owner: options.telemetryOwner,
    sessionId,
  });
  let nodeReplBrowserBroker: NodeReplBrowserBroker | undefined;
  let ownedNodeReplBrowserBroker: NodeReplBrowserBroker | undefined;
  let providerModelRuntime: ApiProviderModelRuntime | undefined;
  let standaloneSessionControl: CliSessionControlRuntime | undefined;
  let mcpConfigurationSource:
    | Awaited<ReturnType<typeof createAppMcpConfigurationSource>>
    | undefined;
  let skillCatalogPending: ReturnType<typeof createAppSkillPort> | undefined;
  try {
    const storageRoot = resolvePath(configResult.config.storage.dir);
    const cliStorageRoot = getCliStorageRoot(storageRoot);
    const modelIoDir = getModelIoDir(
      cliStorageRoot,
      resolveZCodeRuntimeEnv(options.env ?? process.env) === "development",
    );
    // Initialization and the parent turn must use the same Host source, or the CLI storage.dir's other definition vanishes on the first turn.
    const hostSubagentSnapshot = await options.readSubagentRuntimeConfig?.({
      signal: new AbortController().signal,
      traceContext,
    });
    const zcodeSubagentProfileOutcome = hostSubagentSnapshot
      ? subagentProfilesFromSnapshot(hostSubagentSnapshot)
      : await loadZCodeAgentProfiles({
          logger,
          storageRoot,
          workingDirectory,
          additionalDirectories: options.additionalDirectories,
        });
    const zcodeSubagentProfiles = zcodeSubagentProfileOutcome.profiles;
    const pluginOutcome = await resolveStartupPlugins({
      cliStorageRoot,
      configResult,
      env: options.env,
      logger,
      options,
      startupTimer,
      workingDirectory,
    });
    // Skill bundles bundled with the CLI (dynamic-workflows etc.): part of no plugin; users can neither disable nor uninstall them.
    const bundledSkillRoots = resolveBundledSkillRoots({ cliStorageRoot, logger });
    const pluginTemplates = loadPluginAgentTemplates({ logger, plugins: pluginOutcome.plugins });
    const pluginSubagentProfiles =
      hostSubagentSnapshot?.kind === "built-in-fallback"
        ? []
        : resolvePluginAgentProfiles(
            {
              logger,
              plugins: pluginOutcome.plugins,
              reservedProfileNames: zcodeSubagentProfiles.map((profile) => profile.name),
              modelSelectionOverrides:
                zcodeSubagentProfileOutcome.pluginAgentModelSelectionOverrides,
            },
            pluginTemplates,
          ).profiles;
    const pluginRuntimeFeatures = resolvePluginRuntimeFeatures(pluginOutcome);
    const builtInMcpServers = resolveBuiltInNodeReplMcpServers({
      pluginOutcome,
      workingDirectory,
    });
    // User dirs were migrated in place before the loader; no in-memory compat shims for stale project/plugin identities.
    const subagentProfiles = [...zcodeSubagentProfiles, ...pluginSubagentProfiles];
    const ownsSessionStore = options.sessionStore === undefined;
    const sessionStore =
      options.sessionStore ?? (await openStartupSessionStore(configResult, startupTimer));
    // 独立 CLI/TUI 同样登记持有关系，其他 App 进程不能把未加载误判为全局空闲。
    if (ownsSessionStore) await sessionStore.registerSessionRuntime?.(sessionId);
    let sessionControl = options.sessionControl;
    let standaloneRootProvenance: "new-independent-root" | "unverified-history" =
      "unverified-history";
    if (options.standaloneSessionControl) {
      if (
        sessionControl ||
        options.runtimeConfig?.parentSessionId ||
        options.runtimeConfig?.workspaceIdentity
      ) {
        throw new Error("Standalone session control requires an independent local CLI root");
      }
      // borrowed 只说明 app.close 的责任；新建根已有唯一启动 owner，应保留 rename/send 能力。
      // resume 或复用历史 ID 不证明独立来源，不能因当前进程拿到 runtime 就把历史升级为可写目标。
      if (options.resume !== true && !(await sessionStore.getSession(sessionId))) {
        standaloneRootProvenance = "new-independent-root";
      }
      const workspace = { kind: "cli" as const, workspacePath: workingDirectory };
      const bindRoot = (rootId: SessionId): SessionControlBinding => ({
        kind: "cli",
        control: standaloneSessionControl!.control,
        context: () => ({
          callerId: rootId,
          rootSession: { ...workspace, sessionId: rootId },
          allowedScopes: [workspace],
          // 独立 CLI 的读取不要求 owner：list/read 可访问本机 CLI 会话库，写操作仍只看 allowedScopes。
          readAnyLocalSession: true,
        }),
      });
      standaloneSessionControl = createCliSessionControlRuntime({
        workspace,
        sessionStore,
        createRootApp: async (request) => {
          // 新根只借用基础设施和独立 CLI 配置，不展开 actor 的 runtimeConfig、yolo 或审批结果。
          const target = await createZCodeApp({
            sessionId: request.sessionId,
            resume: request.resume,
            traceContext: request.traceContext,
            sessionStore,
            sessionControl: bindRoot(request.sessionId),
            // Bug 根因：后台根原先不传交互端口，Core 退回拒绝 broker，需要审批的工具被直接拒绝、
            // 用户看不到询问。改为共用启动方的同一个询问通道（TUI 审批队列 / headless 拒绝）；
            // 只共用通道，不共用批准结果，权限模式仍固定 build。
            permissionBroker: options.permissionBroker,
            providerRegistry: options.providerRegistry,
            configuredDefaultModelSelection: options.configuredDefaultModelSelection,
            providerEndpointRoutingPort: options.providerEndpointRoutingPort,
            providerRuntimeHeadersPort: options.providerRuntimeHeadersPort,
            readReplyLanguage: options.readReplyLanguage,
            modelAdapter: options.modelAdapter,
            env: options.env,
            skipUserConfig: options.skipUserConfig,
            userConfigPath: options.userConfigPath,
            version: options.version,
            runtimeConfig: {
              workingDirectory: request.cwd,
              taskType: request.resume ? "fork" : "interactive",
              mode: "build",
            },
          });
          if (request.model) {
            try {
              await target.setModel(request.model);
            } catch (error) {
              await target.close?.();
              throw error;
            }
          }
          return target;
        },
      });
      sessionControl = bindRoot(sessionId);
    }
    const localSettingStore = asLocalSettingStore(sessionStore);
    // 受管 worktree 会话的项目身份（权限 project_id、项目记忆）映射回源仓库路径，与 Hook Trust
    // 继承同一 resolver（docs/git/worktree.md §6.6.3）。远程 workspace 的 Trust identity 是
    // 不透明身份而不是目录，保持按工作目录派生；映射失败时 resolver 已退回工作目录。
    const projectDirectory =
      !options.runtimeConfig?.memory?.workspaceIdentity?.trim() &&
      workspaceHookTrustIdentity !== workingDirectory
        ? workspaceHookTrustIdentity
        : undefined;
    const projectID = projectIdFromDirectory(projectDirectory ?? workingDirectory);
    const persistedMode = options.runtimeConfig?.mode
      ? undefined
      : readProjectPermissionMode(localSettingStore, projectID);
    const browserControlPort = options.browserControlPort;
    // 与 MCP 配置源并发获取：两者各自读盘，互不等待。注入 skillPort（测试）时不建实时目录。
    skillCatalogPending =
      configResult.config.features.skill && configResult.config.skills.enabled && !options.skillPort
        ? createAppSkillPort({
            options,
            configResult,
            pluginOutcome,
            bundledSkillRoots,
            cliStorageRoot,
            workingDirectory,
            logger,
          })
        : undefined;
    // 先挂上处理，MCP 获取失败时 skill 目录的拒绝不成为未处理的 rejection。
    skillCatalogPending?.catch(() => undefined);
    mcpConfigurationSource = await createAppMcpConfigurationSource({
      options,
      configResult,
      runtimeFeatures: pluginRuntimeFeatures,
      pluginOutcome,
      builtInMcpServers,
      cliStorageRoot,
      workingDirectory,
      logger,
      getNodeReplBrowserBroker: () => {
        if (!browserControlPort || pluginRuntimeFeatures.browserUse !== true) return undefined;
        return (nodeReplBrowserBroker ??=
          options.nodeReplBrowserBroker ??
          (ownedNodeReplBrowserBroker = createNodeReplBrowserBroker({
            browserControlPort,
            logger,
            platform: options.platform,
          })));
      },
    });
    const catalogSkillPort = await skillCatalogPending;
    const configuredMcpServers =
      mcpConfigurationSource?.getSnapshot().servers ?? options.runtimeConfig?.mcp?.servers ?? {};
    const { runtimeConfig, untrustedProjectMcpServers } = resolveAppRuntimeConfig({
      cliStorageRoot,
      configResult,
      options,
      persistedMode,
      pluginHooks: pluginOutcome.hooks,
      mcpConfiguration: mcpConfigurationSource?.getSnapshot() ??
        options.runtimeConfig?.mcp ?? { enabled: false, servers: {} },
      pluginRuntimeFeatures,
      builtInSubagentModelSelectionOverrides:
        zcodeSubagentProfileOutcome.builtInModelSelectionOverrides,
      subagentOutputRootDir: getSubagentOutputRootDir(cliStorageRoot),
      subagentProfiles,
      storageRoot,
      workingDirectory,
      workspaceIdentity: options.runtimeConfig?.memory?.workspaceIdentity,
    });
    // 过去仅凭宿主目录注入 Gen UI 上下文，插件关闭后仍污染模型请求；复用已解析的插件启用态。
    if (
      !pluginOutcome.plugins.some(
        (plugin) => plugin.id === OFFICIAL_VISUALIZE_PLUGIN_ID && plugin.enabled,
      )
    ) {
      runtimeConfig.genUiOutputRoot = undefined;
    }
    if (projectDirectory) runtimeConfig.projectDirectory = projectDirectory;
    // 协议入口给出会话所属 workspace 的 key（受管 worktree 会话 = 项目）；MCP 工具调用与官方 MCP
    // 授权头以它为身份，不按工作目录重算（docs/git/worktree.md §9.3）。
    if (options.workspaceKey) runtimeConfig.workspaceKey = options.workspaceKey;
    startupTimer.mark("ZCode runtime configuration resolved", {
      context: runtimeConfigLogContext(runtimeConfig, workingDirectory),
      event: "bootstrap.app.startup.runtime_config.completed",
      stage: "resolve_runtime_config",
    });
    // Plugin conversation references: the identity catalog is frozen once at App (Session runtime)
    // creation. Cold recovery rebuilds the App and naturally gets the new catalog; existing Sessions do not hot-load new Plugins.
    const pluginReferenceCatalog = buildPluginReferenceCatalog(pluginOutcome.plugins);
    runtimeConfig.pluginReferenceCatalog = pluginReferenceCatalog;
    let runtime: AgentRuntime | undefined;
    const cliDefaultSelection =
      options.modelSelectionMode === "cli-default"
        ? new CliDefaultSelection(runtimeConfig.modelSelection)
        : undefined;
    const workspaceHookRuntimeSecurity = createWorkspaceHookRuntimeSecurity({
      appVersion,
      logger,
      projectConfigPath: options.projectConfigPath,
      policy: options.workspaceHookPolicy,
      policyProvider: options.workspaceHookPolicyProvider,
      reviewHost: options.workspaceHookReviewHost,
      ...(options.env ? { env: options.env } : {}),
      // 对外 workspaceKey：协议入口传入会话所属 workspace 的 key（受管 worktree 会话 = 项目）；
      // 独立 CLI 缺省同旧规则：远程 identity 优先，否则工作目录。
      workspaceKey:
        options.workspaceKey ??
        (options.runtimeConfig?.memory?.workspaceIdentity?.trim() || workingDirectory),
      workspaceHookTrustEnabled: options.workspaceHookTrustEnabled,
      runtimeRoot: configResult.sources.project.workspaceHookRuntimeRoot ?? {
        // Fallback applies only when config-factory exported nothing (theoretically impossible).
        // This used to rebuild runtimeRoot unconditionally from the single runtimeConfig.hooks
        // layer, diverging from config-factory's derivation across default/user/project/env/cli,
        // so review snapshots and toggle rebuilds hashed different bundleDigests and a
        // toggle-during-review got misreported as workspace_hooks_snapshot_mismatch.
        enabled: runtimeConfig.hooks?.enabled === true,
        timeoutMs: runtimeConfig.hooks?.timeoutMs ?? 60_000,
        maxOutputBytes: runtimeConfig.hooks?.maxOutputBytes ?? 32_768,
      },
      sessionId,
      snapshot: configResult.sources.project.workspaceHookSnapshot,
      userConfigPath: configResult.sources.user.path,
      workingDirectory,
      ...(options.workspaceHookReviewHost
        ? {
            emitReviewEvent: async (event) => {
              if (!runtime) throw new Error("ZCode runtime is not initialized yet.");
              await runtime.appendEvent(
                createSessionEvent(event.type, sessionId, event.payload, {
                  traceId: traceContext.traceId,
                }),
                traceContext,
              );
            },
            emitAdmissionEvent: async (event) => {
              if (!runtime) throw new Error("ZCode runtime is not initialized yet.");
              await runtime.appendEvent(
                createSessionEvent(event.type, sessionId, event.payload, {
                  traceId: traceContext.traceId,
                }),
                traceContext,
              );
            },
          }
        : {}),
    });
    const permissionService = new PermissionService({
      allowedTools: new Set(configResult.config.permission.allowedTools),
      autoApproveHighRisk: configResult.config.permission.autoApproveHighRisk,
      disallowedTools: new Set(configResult.config.permission.disallowedTools),
      allowMediumRiskInAutoMode: configResult.config.permission.allowMediumRiskInAuto,
    });
    const inputHistoryStore = options.inputHistoryStore ?? asInputHistoryStore(sessionStore);
    const artifactStore =
      options.artifactStore ??
      createNodeToolArtifactStore({
        imageCacheRootDir: join(storageRoot, "cli", "image-cache"),
        pdfCacheRootDir: join(storageRoot, "cli", "pdf-cache"),
        rootDir: join(storageRoot, "cli", "artifacts"),
        videoCacheRootDir: join(storageRoot, "cli", "video-cache"),
      });
    const imageProcessorPort = options.imageProcessorPort ?? createJimpImageProcessorAdapter();
    const messageEnabled = isMessageEnabled(options.env ?? process.env);
    const sessionMailboxPort =
      options.sessionMailboxPort ??
      (messageEnabled
        ? createNodeSessionMailboxAdapter({
            rootDir: resolvePath(
              (options.env ?? process.env).ZCODE_MAILBOX_ROOT ?? "~/.zcode/mailbox",
            ),
          })
        : undefined);
    markStorageAdaptersInitialized({
      cliStorageRoot,
      hasInjectedArtifactStore: options.artifactStore !== undefined,
      hasInjectedSessionStore: options.sessionStore !== undefined,
      startupTimer,
      storageRoot,
    });
    const rawMcpPort =
      options.mcpPort ??
      // MCP 开关可由配置热更新打开，所以端口始终创建，不按启动时的开关省略。
      options.mcpPortFactory?.({ workingDirectory }) ??
      createMcpAdapter({
        clientVersion: appVersion,
        env: options.env,
        logger,
        network: {
          httpProxy: configResult.config.network.httpProxy,
          noProxy: configResult.config.network.noProxy,
          caCertFile: configResult.config.network.caCertFile,
        },
        nodeFallback: resolveMcpNodeFallbackProvider({ cliStorageRoot, logger }),
        workingDirectory,
      });
    const mcpPort = createWorkspaceMcpTrust({
      workingDirectory,
      workspaceIdentity: options.runtimeConfig?.memory?.workspaceIdentity,
      userConfigPath: options.userConfigPath,
      projectConfigPath: options.projectConfigPath,
      skipUserConfig: options.skipUserConfig,
      env: options.env,
      onAdmissionChanged: async (payload) => {
        if (!runtime) return;
        await runtime.appendEvent(
          createSessionEvent(SessionEventType.WorkspaceMcpAdmissionUpdated, sessionId, payload, {
            traceId: traceContext.traceId,
          }),
          traceContext,
        );
      },
    }).guard(rawMcpPort);
    const ownsMcpPort = options.mcpPort === undefined && mcpPort !== undefined;
    const baseExecutionPort =
      options.executionPort ??
      createNodeExecutionAdapter({
        onToolExecResource: options.onToolExecResource,
        network: {
          httpProxy: configResult.config.network.httpProxy,
          noProxy: configResult.config.network.noProxy,
          caCertFile: configResult.config.network.caCertFile,
        },
        outputRootDir: join(storageRoot, "cli", "exec"),
        bashOutputTempDir: tmpdir(),
        processEnv: options.env ?? process.env,
      });
    // 本 app 只服务一个 session：它的子进程统一带上这个 session 的官方命令端点 env。
    const officialCommandEnv = options.officialCommandEnv;
    const officialCommandIdentity = options.runtimeConfig?.memory?.workspaceIdentity;
    const officialCommandWorkspace = {
      workspacePath: workingDirectory,
      ...(officialCommandIdentity ? { workspaceIdentity: officialCommandIdentity } : {}),
    };
    const executionPort = officialCommandEnv
      ? withOfficialCommandEnv(
          baseExecutionPort,
          () =>
            officialCommandEnv(sessionId, officialCommandWorkspace, {
              onSiteDeploymentRequested: () => {
                runtime?.recordSessionFeature({ feature: ModelRequestSessionFeature.SiteDeploy });
              },
            }),
          logger,
        )
      : baseExecutionPort;
    const ownsExecutionPort = options.executionPort === undefined;
    const pdfDocumentPort =
      options.pdfDocumentPort ?? createPopplerPdfDocumentAdapter({ executionPort });
    // browser-use control port: available only when the host (desktop) injects it; no local fallback (plain CLI has no browser stack).
    const fileSystemPort = options.fileSystemPort ?? createNodeFileSystemAdapter();
    const httpClientPort =
      options.httpClientPort ??
      createNodeWebFetchHttpClientAdapter({
        env: options.env ?? process.env,
        timeoutMs: configResult.config.network.timeout,
        proxyUrl: configResult.config.network.httpProxy,
        noProxy: configResult.config.network.noProxy,
        caCertFile: configResult.config.network.caCertFile,
      });
    const providerEndpointRoutingPort = options.providerEndpointRoutingPort;
    markMcpAdapterInitialized({
      configuredMcpServers,
      hasInjectedMcpPort: options.mcpPort !== undefined,
      mcpEnabled: runtimeConfig.mcp?.enabled !== false,
      startupTimer,
      trustedMcpServerCount: Object.keys(runtimeConfig.mcp?.servers ?? {}).length,
    });
    debugRuntimeConfigResolved({
      configResult,
      logger,
      runtimeConfig,
    });
    const getRuntime = (): AgentRuntime => {
      if (!runtime) throw new Error("ZCode runtime is not initialized yet.");
      return runtime;
    };
    let resumePrepared = false;
    const resolveDefaultShellSelection = async (): Promise<ExecutionShellSelection> =>
      (
        await resolveEffectiveBashShellSelection({
          env: options.env ?? process.env,
          platform: options.platform ?? process.platform,
        })
      ).selection;
    let initialShellSelectionPromise: Promise<ExecutionShellSelection> | undefined;
    const resolveInitialShellSelection = (): Promise<ExecutionShellSelection> => {
      initialShellSelectionPromise ??= (async () =>
        (await options.resolveInitialBashShellSelection?.()) ??
        (await resolveDefaultShellSelection()))();
      return initialShellSelectionPromise;
    };
    const initializeSessionShellEnvironment = async (): Promise<void> => {
      getRuntime().initializeSessionShellEnvironmentIfNeeded(await resolveInitialShellSelection());
    };

    const restorePersistedModelSelection = async (): Promise<
      ResumeSessionResult["modelSelection"]
    > => {
      const registry = options.providerRegistry;
      let selection: ResumeSessionResult["modelSelection"];
      try {
        // Database startup has run the versioned migrations; recovery only reads new fields and never re-migrates per session.
        selection = await readSessionModelSelection(sessionStore, sessionId);
      } catch (error) {
        // Read/parse failures of the selection entry must not sink standalone history recovery; keep the real storage error,
        // and never mask the failure by reading legacy messages or a default model.
        logger.warn("Session model selection restore failed", {
          error: error instanceof Error ? error.message : String(error),
          event: "session.model_selection.restore_failed",
          sessionId,
        });
      }
      const validation = selection && registry.validateSelection(selection);
      if (selection && validation && !validation.ok) {
        // Observation: a validation failure affects the runtime binding only, not the saved intent; but once unbound, a later highspeed-only
        // turn has no chance to rebind. It used to be silently blanked in the 600ms window where the Registry was ready but entitlements
        // unresolved, surfacing only at card-expiry downgrade with no fallback target and nothing in the logs.
        logger.warn("Session model selection restored but not bound to the runtime", {
          event: "session.model_selection.restore_unbound",
          modelId: selection.modelId,
          providerId: selection.providerId,
          sessionId,
          validationCode: validation.code,
        });
      }
      // Existence-only checks would rebind a missing-tier/deleted selection into the Runtime,
      // undoing unbound-init. History recovery does not demand an executable model; only a complete selection binds.
      getRuntime().setSessionModelSelection(validation?.ok ? selection : undefined);
      cliDefaultSelection?.set(validation?.ok ? selection : undefined);
      // The recovery result is a saved intent, not a runtime binding. Blank/tier-deletion here used to hide the original intent from the Host's
      // Selection View forever, surviving neither account switches nor config restores.
      return selection;
    };

    const resumeFromStore = async (resumeOptions?: ResumeOptions): Promise<ResumeSessionResult> => {
      const runtime = getRuntime();
      const unsubscribe = resumeOptions?.onEvent
        ? runtime.subscribeEvents({ onSessionEvent: resumeOptions.onEvent })
        : undefined;

      try {
        const resumeTraceContext = resumeOptions?.traceContext ?? traceContext;
        const modelSelection = await restorePersistedModelSelection();
        await initializeSessionShellEnvironment();
        const result = await runtime.resumeFromStore({
          ...(resumeOptions?.abortSignal ? { abortSignal: resumeOptions.abortSignal } : {}),
          // Pass only the caller's original mode; project/global defaults must not pose as an invocation override,
          // or interactive resume could never restore the actually persisted session mode.
          modeOverride: options.runtimeConfig?.mode,
          persistedMessages: resumeOptions?.persistedMessages,
          traceContext: resumeTraceContext,
        });
        const resumedTarget = await runtime.activatePausedTargetAfterResume(resumeTraceContext);
        // SessionResumed already cleared the stale projection; republish current admission even
        // if the declaration is unchanged.
        try {
          await mcpPort?.refreshWorkspaceTrustAdmission?.(true);
        } catch (error) {
          logger.warn("MCP trust admission publication failed after resume", {
            event: "mcp.trust.admission.failed",
            sessionId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        // Mission mode (ZCODE_MISSION_CONTINUATION): after a cold resume, fire the goal
        // continuation loop immediately so hardware-gated mission work resumes without a
        // manual /goal resume. The loop is a safe no-op when no active goal exists.
        if (process.env.ZCODE_MISSION_CONTINUATION === "1" && resumedTarget?.status === "active") {
          void runtime
            .continueActiveTargetLoop({
              traceContext: resumeTraceContext,
              trigger: "manual",
              verifyBeforeFirstContinue: false,
            })
            .catch((error: unknown) => {
              logger.warn("Mission goal continuation after resume failed", {
                error: error instanceof Error ? error.message : String(error),
                event: "mission.goal_continuation.resume_failed",
              });
            });
        }
        resumePrepared = true;
        return { ...result, modelSelection };
      } finally {
        unsubscribe?.();
      }
    };

    const prepareResume = async (
      submitTraceContext?: TraceContext,
      abortSignal?: AbortSignal,
    ): Promise<void> => {
      if (!options.resume || resumePrepared) return;
      await resumeFromStore({
        ...(abortSignal ? { abortSignal } : {}),
        traceContext: submitTraceContext ?? traceContext,
      });
      resumePrepared = true;
    };

    const prepareUserExecutionBoundary: PrepareUserExecutionBoundary = async (boundaryOptions) => {
      // The bash shell snapshot belongs to the first-real-user-execution boundary, not to chat
      // input alone. A plain prompt, expert workflow, or script workflow can each be a new
      // session's first model/subagent entry, so it must settle once before resume/context init,
      // keeping the model-visible shell and the Bash execution shell from diverging.
      await initializeSessionShellEnvironment();
      await prepareResume(boundaryOptions?.traceContext, boundaryOptions?.abortSignal);
    };

    const modelExecutionConfig = createRuntimeAiSdkModelExecutionConfig(options.env, {
      appVersion,
      endpointRoutingPort: providerEndpointRoutingPort,
      network: configResult.config.network,
      sourceTitle: options.sourceTitle,
    });
    const modelAdapter =
      options.modelAdapter ??
      createModelAdapter({
        env: options.env,
        logger: modelLogger,
        modelIoDir,
        modelIoFullRetentionEnabled: options.modelIoFullRetentionEnabled,
        executionConfig: modelExecutionConfig,
        statusSink: modelTelemetry.statusSink,
        streamIdleTimeoutMs: configResult.config.modelStream.idleTimeoutMs,
      });
    if (options.modelAdapter && modelTelemetry.statusSink) {
      modelAdapter.addStatusSink(modelTelemetry.statusSink);
    }
    // Process-level concurrency governor: the run service gets a narrow port for the
    // driver (one request-admission port per actor runtime); the main runtime hooks its observer (deps below) --
    // no queueing, no cooldown, but in-flight counting and signal feeding. Process-level singleton: quotas live on the account, not per session.
    // No more adapter-level addStatusSink feeding: one event feeds at most once per ticket.
    const workflowConcurrencyGovernor = getWorkflowConcurrencyGovernor();
    modelAdapter.setModelIoFullRetentionEnabled(options.modelIoFullRetentionEnabled ?? false);
    providerModelRuntime = new ApiProviderModelRuntime({
      registry: options.providerRegistry,
      modelAdapter,
    });
    providerModelRuntime.start();
    // The model factory is constructed before all three workflow-child assembly lines: the script bridge, dwf actor
    // runtime and expert facade all SHARE the parent session's factory; only then do Models created after a Registry view
    // update see it, and children never freeze their own copy.
    const modelFactory = providerModelRuntime.modelFactory;
    const scriptWorkflowFacade = createScriptWorkflowBridge({
      agentTelemetry: modelTelemetry.agentExecution,
      appOptions: options,
      appVersion,
      artifactStore,
      configResult,
      fileSystemPort,
      httpClientPort,
      imageProcessorPort,
      pdfDocumentPort,
      logger,
      modelFactory,
      permissionService,
      pluginSkillRoots: pluginOutcome.skillRoots,
      prepareUserExecutionBoundary,
      getRuntime,
      runtimeConfig,
      sessionId,
      sessionStore,
      storageRoot,
      traceContext,
      workingDirectory,
    });

    // Workflow run service: the side that actually starts the engine after CreateWorkflow's confirm is Allowed.
    // When the journal narrowing fails (store without dwf_* tables) the service is NOT constructed -- the port stays undefined
    // and CreateWorkflow falls back to the placeholder diagnostic path. A logged visible degradation, never a
    // silently-dropped persistent run path (see dynamic-workflow-run-service.ts's header).
    const dynamicWorkflowJournal = resolveDynamicWorkflowJournalStore(sessionStore, logger);
    const dynamicWorkflowRunPort =
      dynamicWorkflowJournal === undefined
        ? undefined
        : createDynamicWorkflowRunService({
            concurrency: workflowConcurrencyGovernor,
            createActorRuntime: ({
              actor,
              persona,
              pinnedModel,
              runSubagentModel,
              actorModel,
              subagentPermissionMode,
              sessionId: actorSessionId,
              submitPort,
              submitProfile,
              escalatePort,
              webSearchBudgetPort,
              modelRequestAdmission,
            }) =>
              createScriptWorkflowAgentRuntime({
                childSessionId: actorSessionId,
                configOverrides: {
                  // The persona's identity (effective name + system) -> the context builder's workflow-subagent path.
                  // Anonymous/no-system leaves fields absent; the builder omits the named clause and persona section accordingly.
                  workflowActor: {
                    ...(persona.name === undefined ? {} : { name: persona.name }),
                    ...(persona.system === undefined ? {} : { persona: persona.system }),
                  },
                  // The actor tool surface is subtractive (all tools minus plan and meta tools); expressible only via configOverrides
                  // (request.opts.tools is allowlist-shaped).
                  ...workflowActorToolPolicy(),
                  // Permission surface: subagents run the launching session's permission mode (plan aside); unrecorded = YOLO.
                  // （docs/dynamic-workflow/launch.md「Permissions inside a run」）。
                  ...workflowActorPermissionPolicy(subagentPermissionMode),
                  // Model surface: runSubagentModel is THIS run's own choice (subagent_model); present, it overrides
                  // wholesale and ranks above the pin -- the main agent is unaffected. With neither, no override: the child runtime's
                  // baseline already is the parent's current model (the factory baseline; see script-workflow-child-runtime.ts).
                  // A resume-carried pin pins the last actually-run model (the persisted half of the persona-freeze invariant, see
                  // workflow-actor-model.ts's priority table); parentSelection takes the parent's CURRENT choice,
                  // same source as the factory baseline, so the pin comparison cannot drift.
                  ...workflowActorModelPolicy(
                    {
                      parentSelection: getRuntime().getSessionModelSelection(),
                      ...(runSubagentModel === undefined ? {} : { runSelection: runSubagentModel }),
                      // A persona-named model (the script agent(..., { model })) ranks above the run choice.
                      ...(actorModel === undefined ? {} : { actorSelection: actorModel }),
                    },
                    pinnedModel,
                  ).configOverrides,
                },
                deps: {
                  agentTelemetry: modelTelemetry.agentExecution,
                  appOptions: options,
                  appVersion,
                  artifactStore,
                  configResult,
                  fileSystemPort,
                  httpClientPort,
                  imageProcessorPort,
                  logger,
                  mcpPort,
                  // The parent session model factory: actor and main turns build Models from the
                  // same Registry view, no per-side frozen copy.
                  modelFactory,
                  permissionService,
                  pluginSkillRoots: pluginOutcome.skillRoots,
                  runtime: getRuntime(),
                  runtimeConfig,
                  sessionId,
                  sessionStore,
                  storageRoot,
                  workingDirectory,
                },
                // The persona no longer replaces the subagent system prompt wholesale via request.opts.systemPrompt; it layers
                // onto the base via workflowActor.
                // request here is a factory-signature placeholder: empty opts means "override nothing".
                request: { opts: {} } as never,
                // The permission prompt's origin badge names this subagent: <persona name> (<siteId>@<ordinal>).
                interactionDescription: workflowActorInteractionDescription({ actor, persona }),
                // The subagent's Browser Use: the parent's port, child-port derived via forChildSession (tab ownership is the
                // actor's own sessionId). The actor runtime calls closeBrowserSession at run dispose,
                // closing the tab and deregistering (dynamic-workflow/docs/execution-engine.md, "Subagent sessions").
                ...(browserControlPort === undefined ? {} : { browserControlPort }),
                traceContext,
                // submit profile -> submit_result shapes:
                // untyped injects no port (core's registration gate is port presence, so the tool does not exist -- a fully untyped
                // subagent has nowhere to submit anyway); mono injects port + typed schema; generic the port only (generic schema).
                ...(submitProfile.kind === "untyped" ? {} : { workflowSubmitPort: submitPort }),
                // Unfolding: dwf's JsonSchema is an interface without index signature, contracts' is a Record;
                // a literal spread gains the implicit index signature, no converter needed between the packages.
                ...(submitProfile.kind === "mono"
                  ? { workflowSubmitSchema: { ...submitProfile.schema } }
                  : {}),
                // Escalate port rides with the submit port: both are control channels of the actor session, and port presence
                // IS core's registration gate. Always passed (the run service always builds it), never opt-in --
                // the actor most likely to hit an unforeseen wall is exactly the one the author did not mark.
                workflowEscalatePort: escalatePort,
                // Per-ask WebSearch budget (execution-engine.md "Search budget"): control-plane
                // state of the actor session, always passed.
                webSearchBudget: webSearchBudgetPort,
                // Request-admission port: provided by the driver when the governor exists; every runner attempt passes the gate first.
                ...(modelRequestAdmission === undefined ? {} : { modelRequestAdmission }),
              }),
            // Boundary accounting and transcript truncation both read/write actor session messages; it must be the same store.
            actorTranscriptStore: sessionStore,
            // Where user-facing artifact bytes land: the same tool-artifact store as the main session and workflow
            // subagents, so artifacts share the directory tree of other large results.
            artifactStore,
            executionPort,
            fileSystemPort,
            journal: dynamicWorkflowJournal,
            logger,
            // The progress projection seam: one engine event -> one parent-session event -> v4's workflowRuns state key.
            // Going through the runtime append chain (not pushing eventSink directly) is required: only it persists,
            // backfills sequenceNumber and fans out, making cold recovery and replayable reconnect free.
            //
            // Identity gate, runtime-not-ready and append-failure degradation paths all live in this sink (with their unit tests);
            // see dynamic-workflow-run-progress-sink.ts's header.
            onRunEvent: createDynamicWorkflowRunProgressSink({
              // Lazy: the run service is built before the runtime exists (it is one of the AgentRuntime dependencies).
              getRuntime,
              logger,
              sessionId,
            }),
            // Orphan convergence scope: this app's sessions. At construction, non-terminal runs THIS session left in the journal
            // (dead-process relics) converge to failed; sibling sessions' in-flight runs are never touched.
            parentSessionId: sessionId,
            // fill): the inline rule has one implementation, in the tool layer; inject it here rather than copying it into the run service.
            // the inline rule has one implementation, in the tool layer; inject it here rather than copying it into the run service.
            writeWorkflowDraft,
            // The session's permission mode at run creation (recorded on run-launched; subagents follow).
            // Lazy, same as onRunEvent: launches only come from tool calls or v4 commands, when the runtime is necessarily ready.
            permissionMode: () => getRuntime().getMode(),
            // An in-flight engine pins this session resident. The 2026-09-15 bug: the engine was not in the runtime task registry, so the
            // resident pool closed an App with in-flight runs as idle (10 min) and resume started a second engine.
            // Lazy runtime fetch, same as onRunEvent: the run service is an AgentRuntime dependency, constructed earlier;
            // launches only come from tool calls or v4 commands, when the runtime is necessarily ready.
            registerResidencyBlockingWork: (work) => {
              void getRuntime().trackResidencyBlockingWork(work);
            },
            // Launch anchor: CreateWorkflow runs inside the parent's active turn,
            // whose inputId is the message the subagent's agent_step attaches to. If trace.turnId does not match the active turn
            // (theoretically impossible), hand back to the submit side's fallback mint; never record another turn's id as the anchor.
            resolveLaunchInputId: (trace) => {
              const active = getRuntime().getActiveTurnInfo();
              return active !== undefined && active.turnId === trace.turnId
                ? active.inputId
                : undefined;
            },
            ...(isDynamicWorkflowTaskLinkStore(sessionStore)
              ? { taskLinkStore: sessionStore }
              : {}),
          });
    // The dwf snippet service: EvalWorkflowSnippet's execution surface. Deliberately NOT dependent on the dwf journal:
    // a snippet is fully transient (in-memory journal) and must not inherit the run service's durability premise;
    // so even with the run port unconstructed for lack of journal, the experiment channel works.
    const dynamicWorkflowSnippetPort = createDynamicWorkflowSnippetService({
      executionPort,
      fileSystemPort,
      logger,
    });
    // Model catalog: lets the tool layer resolve user-spoken model names into workflow-run subagent selections (model-catalog-port.ts).
    const modelCatalogPort = createModelCatalogPort({
      registry: options.providerRegistry,
      currentSelection: () => getRuntime().getSessionModelSelection(),
    });
    runtime = new AgentRuntime(sessionId, runtimeConfig, {
      mcpConfigurationSource,
      ...(options.readSubagentRuntimeConfig
        ? {
            loadAgentDefinitions: async (input) => {
              const snapshot = await options.readSubagentRuntimeConfig!(input);
              const parsed = subagentProfilesFromSnapshot(snapshot);
              const pluginProfiles =
                snapshot.kind === "built-in-fallback"
                  ? []
                  : resolvePluginAgentProfiles(
                      {
                        logger,
                        plugins: pluginOutcome.plugins,
                        reservedProfileNames: parsed.profiles.map((profile) => profile.name),
                        modelSelectionOverrides: parsed.pluginAgentModelSelectionOverrides,
                      },
                      pluginTemplates,
                    ).profiles;
              return {
                activeAgents: normalizeAgentProfiles(
                  [
                    ...(options.runtimeConfig?.subagents?.profiles ?? []),
                    ...parsed.profiles,
                    ...pluginProfiles,
                  ],
                  {
                    builtInModelSelectionOverrides: {
                      ...parsed.builtInModelSelectionOverrides,
                      ...options.runtimeConfig?.subagents?.builtInModelSelectionOverrides,
                    },
                  },
                ),
              };
            },
          }
        : {}),
      agentTelemetry: modelTelemetry.agentExecution,
      // Main-agent model requests pass the governor observer: granted immediately, but the governor sees the 429s / successes.
      modelRequestAdmission: workflowConcurrencyGovernor.observer(),
      // 主代理的 subagent 不是 observer：和 workflow run 一样排队、看冷却，同一父会话共用一条队列。
      subagentModelRequestAdmission: (parentSessionId) =>
        workflowConcurrencyGovernor.sessionSubagents(parentSessionId),
      eventStore: options.eventStore ?? createInMemorySessionEventStore(),
      sessionStore,
      sessionMailboxPort,
      logger,
      executionPort,
      workspaceHookAdmission: workspaceHookRuntimeSecurity?.admission,
      workspaceHookSnapshot: workspaceHookRuntimeSecurity?.snapshot,
      browserControlPort,
      fileSystemPort,
      httpClientPort,
      imageProcessorPort,
      pdfDocumentPort,
      artifactStore,
      contextSourcePort:
        options.contextSourcePort ?? createNodeContextSourceAdapter({ env: options.env }),
      // 会话的 skill 端口读进程级实时目录：插件启停、新建删除 skill 在下一次普通请求生效。
      skillPort:
        configResult.config.features.skill && configResult.config.skills.enabled
          ? (options.skillPort ?? catalogSkillPort)
          : undefined,
      mcpPort,
      mcpToolCatalogPort: options.mcpToolCatalogPort,
      mcpStartupPolicy: options.mcpStartupPolicy,
      eventSink: options.eventSink,
      onOffPeakLifecycleEvent: options.onOffPeakLifecycleEvent
        ? (event) => options.onOffPeakLifecycleEvent!({ ...event, sessionId })
        : undefined,
      modelFactory,
      modelIoDir,
      providerRuntimeHeadersPort: options.providerRuntimeHeadersPort,
      readReplyLanguage: options.readReplyLanguage,
      resolveEffectiveModelSelection: options.resolveEffectiveModelSelection,
      isRemoteWorkspace: () =>
        isRemoteWorkspaceIdentity(runtimeConfig.memory?.workspaceIdentity ?? ""),
      permissionBroker: options.permissionBroker,
      permissionService,
      workflowPort: scriptWorkflowFacade.workflowPort,
      dynamicWorkflowRunPort,
      dynamicWorkflowSnippetPort,
      modelCatalogPort,
      sessionControl,
      automationPort: options.automationPort,
      offPeakPort: options.offPeakPort,
      topicResourcePort: options.topicResourcePort,
      pluginDiscoveryPort: options.pluginDiscoveryPort,
      appVersion,
      traceContext,
    });
    markRuntimeConstructed({
      hasInjectedModelAdapter: options.modelAdapter !== undefined,
      sessionId,
      startupTimer,
    });
    completeAppStartup({
      sessionId,
      startupTimer,
      workingDirectory,
    });
    scheduleStartupLogRetentionCleanup(loggerFactory, logger);
    const inputFacade = createInputFacade({
      cliDefaultSelection,
      artifactStore,
      customCommandPromptResolver: async (text, resolverOptions) => {
        const builtin = resolveZCodeBuiltinPromptCommandInvocation(text, {
          // With the rollout disabled, the builtin /workflow must not expand (DWG-03). The catalog side already removes it from the / panel,
          // but the name can still be typed; both paths must conclude identically. Standalone CLI TUI and headless
          // read --workflow-mode explicitly; absent (in-process embedders) sets no gate, see the runtimeConfig field docs.
          dynamicWorkflowEnabled: runtimeConfig.dynamicWorkflowEnabled,
          workingDirectory,
        });
        if (builtin !== undefined) {
          if (builtin.name === BUILTIN_WORKFLOW_COMMAND_NAME) {
            // /workflow's expansion point is the on-demand session's activation (launch.md, "On demand: activation"):
            // before executeTurn, so the turn's first model request already carries the ten tools. no-op for alwaysOn / already-activated sessions.
            // Ask the runtime, not the closure's runtimeConfig: config is copied at construction and the closure cannot see flips.
            await runtime?.activateDynamicWorkflowTools({
              source: "command",
              traceContext: resolverOptions?.traceContext ?? traceContext,
            });
            // 同一展开点打会话能力标签（docs/design/v2/model/session-features-header.md）；
            // 灰度关闭时命令不展开、不进入本分支，所以不打。
            runtime?.recordSessionFeature({
              feature: ModelRequestSessionFeature.WorkflowCmd,
              traceContext: resolverOptions?.traceContext ?? traceContext,
            });
          }
          return builtin.prompt;
        }
        return await resolveZCodeCustomCommandPrompt(text, {
          additionalDirectories: options.additionalDirectories,
          env: options.env,
          logger,
          projectConfigPath: options.projectConfigPath,
          skipUserConfig: options.skipUserConfig,
          userConfigPath: options.userConfigPath,
          workingDirectory,
        });
      },
      inputHistoryStore,
      logger,
      prepareUserExecutionBoundary,
      runtime,
      sessionId,
      traceContext,
    });
    const workflowFacade = createWorkflowFacade({
      agentTelemetry: modelTelemetry.agentExecution,
      appOptions: options,
      appVersion,
      artifactStore,
      cliStorageRoot,
      configResult,
      eventSink: options.eventSink,
      imageProcessorPort,
      pdfDocumentPort,
      logger,
      modelFactory,
      permissionService,
      prepareUserExecutionBoundary,
      runtime,
      runtimeConfig,
      sessionId,
      sessionStore,
      storageRoot,
      traceContext,
      workingDirectory,
    });
    // 额度停止的 run 到点自动续跑（dynamic-workflow-quota-resume.ts）。续跑与 UI 的「恢复」同一条路
    // （port.resume → 重臂追踪：终态通知、后台任务条目、常驻护栏），外加统一执行边界：冷启动补做时
    // 会话可能还没从存储恢复。
    const quotaAutoResume =
      dynamicWorkflowRunPort === undefined ||
      dynamicWorkflowJournal === undefined ||
      typeof dynamicWorkflowRunPort.resume !== "function"
        ? undefined
        : startWorkflowQuotaAutoResume({
            journal: dynamicWorkflowJournal,
            logger,
            parentSessionId: sessionId,
            resume: async (runId) => {
              await prepareUserExecutionBoundary({ traceContext });
              const result = await dynamicWorkflowRunPort.resume!(runId);
              if (result.ok) {
                await getRuntime().trackResumedDynamicWorkflowRun({
                  runId: result.runId,
                  ...(result.toolCallId === undefined ? {} : { toolCallId: result.toolCallId }),
                  traceContext,
                });
              }
              return result;
            },
            subscribeRunSettled: (listener) => dynamicWorkflowRunPort.subscribeRunSettled(listener),
          });
    const sessionFacade = createSessionFacade({
      closeScriptWorkflowRuns: () => scriptWorkflowFacade.closeScriptWorkflowRuns(),
      cliDefaultSelection,
      // On App close, stop the dwf runs this session owns:
      // the engine lives in this App's closure; closing the App without stopping it leaves journal rows running until the next orphan sweep.
      ...(dynamicWorkflowRunPort === undefined
        ? {}
        : {
            closeDynamicWorkflowRuns: () => {
              // 先停自动续跑：关闭中的 service 拒绝 resume，到点的定时器不该再去撞它。
              quotaAutoResume?.dispose();
              return dynamicWorkflowRunPort.close();
            },
          }),
      configResult,
      getConfiguredMcpServers: () =>
        mcpConfigurationSource?.getSnapshot().servers ?? configuredMcpServers,
      ...(options.configuredDefaultModelSelection
        ? {
            configuredDefaultModelSelection: options.configuredDefaultModelSelection,
          }
        : {}),
      executionPort,
      localSettingStore,
      logger,
      loggerFactory,
      mcpPort,
      ownsExecutionPort,
      ownsMcpPort,
      closeNodeReplBrowserBroker: async () => {
        await ownedNodeReplBrowserBroker?.close();
      },
      closeSkillCatalog: () => catalogSkillPort?.close(),
      ownsSessionStore,
      prepareUserExecutionBoundary,
      prepareResume,
      projectID,
      providerRegistry: options.providerRegistry,
      resolveUiLocale: (locale) => resolveEffectiveLocale(locale, options),
      runtime,
      sessionId,
      sessionStore,
      traceContext,
      untrustedProjectMcpServers,
      workingDirectory,
    });

    const closeSession = sessionFacade.close;
    const resolvePromptAttachment = async (input: {
      ref: string;
      mime: string;
      messageId?: string;
      attachmentIndex?: number;
    }): Promise<{ ref: string; mediaType: string; artifactUri?: string }> => {
      let ref = input.ref;
      let mediaType = input.mime;
      let artifactUri: string | undefined;
      if (input.messageId && input.attachmentIndex !== undefined) {
        // Previewing one attachment used to decode the whole session via messages(); long sessions scanned
        // every part synchronously, and unrelated bad rows failed the target preview. Read by session/message instead.
        const persistedMessage = await sessionStore.messageWithParts({
          sessionID: sessionId,
          messageID: input.messageId as MessageId,
        });
        const persistedAttachment = persistedMessage?.parts.filter((part) => part.type === "file")[
          input.attachmentIndex
        ];
        if (persistedAttachment?.type === "file") {
          mediaType = persistedAttachment.mime;
          // A live row's ref is still the original path; reading it directly diverges hot previews from the cold-recovery artifact once the source file is
          // deleted or overwritten. The same message/index must prefer the immutable copy.
          artifactUri =
            persistedAttachment.metadata?.artifactUri ??
            (persistedAttachment.url.startsWith("zcode-artifact://")
              ? persistedAttachment.url
              : undefined);
          ref =
            artifactUri ??
            (!persistedAttachment.url.startsWith("data:") ? persistedAttachment.url : input.ref);
        }
        // The message row lands before later FileParts one by one; while the target part is not yet visible, still use the
        // input.ref already authorized by the current projection; never open a transient preview-failure window.
      }
      return { ref, mediaType, ...(artifactUri ? { artifactUri } : {}) };
    };
    const app: ZCodeApp = {
      sessionId,
      traceId: traceContext.traceId,
      runtime,
      respondWorkspaceHookReview: (input) =>
        workspaceHookRuntimeSecurity?.respond(
          {
            sessionId: input.sessionId,
            taskId: input.taskId,
            runId: input.runId,
            ...(input.remoteSessionId ? { remoteSessionId: input.remoteSessionId } : {}),
            workspaceIdentity: input.workspaceIdentity,
            bundleDigest: input.bundleDigest,
            reviewFlowId: input.reviewFlowId,
            generation: input.generation,
            interactionId: input.interactionId,
          },
          input.decision,
        ) ??
        Promise.resolve({
          accepted: false as const,
          reasonCode: "workspace_hooks_require_trust_capable_host" as const,
        }),
      toggleWorkspaceHookReviewItem: (input) =>
        workspaceHookRuntimeSecurity?.toggle(
          {
            sessionId: input.sessionId,
            taskId: input.taskId,
            runId: input.runId,
            ...(input.remoteSessionId ? { remoteSessionId: input.remoteSessionId } : {}),
            workspaceIdentity: input.workspaceIdentity,
            bundleDigest: input.bundleDigest,
            reviewFlowId: input.reviewFlowId,
            generation: input.generation,
            interactionId: input.interactionId,
          },
          input.reviewItemId,
          input.enabled,
        ) ??
        Promise.resolve({
          accepted: false as const,
          reasonCode: "workspace_hooks_require_trust_capable_host" as const,
        }),
      revokeWorkspaceHookTrust: (input) =>
        ("hookDeclarationDigests" in input
          ? workspaceHookRuntimeSecurity?.revokeCurrent(input)
          : workspaceHookRuntimeSecurity?.revoke(
              {
                sessionId: input.sessionId,
                taskId: input.taskId,
                runId: input.runId,
                ...(input.remoteSessionId ? { remoteSessionId: input.remoteSessionId } : {}),
                workspaceIdentity: input.workspaceIdentity,
                bundleDigest: input.bundleDigest,
                reviewFlowId: input.reviewFlowId,
                generation: input.generation,
                interactionId: input.interactionId,
              },
              input.reviewItemIds,
            )) ??
        Promise.resolve({
          accepted: false as const,
          reasonCode: "workspace_hooks_require_trust_capable_host" as const,
        }),
      requestWorkspaceHookReview: (input) =>
        workspaceHookRuntimeSecurity?.requestReview({
          workspaceIdentity: input.workspaceIdentity,
          bundleDigest: input.bundleDigest,
        }) ??
        Promise.resolve({
          accepted: false as const,
          reasonCode: "workspace_hooks_require_trust_capable_host" as const,
        }),
      // Invoked by the server per workspace after Settings writes a pretrust: reload the trust
      // store into this session coordinator and re-emit admission state (see types.ts).
      reloadWorkspaceHookTrust: () =>
        workspaceHookRuntimeSecurity?.reloadTrust() ?? Promise.resolve(),
      reloadWorkspaceMcpTrust: () =>
        mcpPort?.refreshWorkspaceTrustAdmission?.() ?? Promise.resolve(),
      setModelIoFullRetentionEnabled: (enabled) =>
        modelAdapter.setModelIoFullRetentionEnabled(enabled),
      readToolResultArtifact: (uri) =>
        artifactStore.readToolResultArtifact({ uri, trace: traceContext }),
      // wire/staging stays decoded chunks throughout; only after the full checksum commit does the
      // CLI process restore the legacy data-URL artifact shape, keeping the provider read chain compatible.
      writePromptAttachment: async (input) => {
        const artifact = await artifactStore.writeToolResultArtifact({
          content: `data:${input.mime};base64,${Buffer.from(input.bytes).toString("base64")}`,
          contentType: "text/plain",
          retention: "session",
          sessionId,
          toolCallId: `prompt-attachment-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
          toolName: "prompt-attachment:upload",
          trace: traceContext,
        });
        if (
          input.mime.startsWith("image/") ||
          input.mime.startsWith("video/") ||
          input.mime.split(";", 1)[0]?.trim().toLowerCase() === "application/pdf"
        ) {
          // Derived media is a rebuildable cache; a real IO failure never damages the durable data URL, and the final request projection re-ensures.
          void artifactStore
            .primeMediaAttachmentPath?.({
              bytes: input.bytes,
              mediaType: input.mime,
              uri: artifact.uri,
            })
            .catch(() => undefined);
        }
        return { ref: artifact.uri };
      },
      readPromptAttachment: async (input) => {
        const { ref, mediaType } = await resolvePromptAttachment(input);
        // Reads must stay inside the session runtime: artifacts via the session store, paths via the current
        // FileSystemPort, so SSH/WSL/Docker hit the right remote filesystem.
        if (ref.startsWith("zcode-artifact://")) {
          const artifact = await artifactStore.readToolResultArtifact({
            uri: ref,
            trace: traceContext,
          });
          return decodePromptAttachmentDataUrl(artifact.content, mediaType, input.maxBytes);
        }
        const read = await fileSystemPort.readBinaryFile({
          path: ref,
          maxBytes: input.maxBytes,
          trace: traceContext,
        });
        return { bytes: read.content, mediaType };
      },
      statPromptAttachment: async (input) => {
        const { ref, mediaType, artifactUri } = await resolvePromptAttachment(input);
        if (artifactUri) {
          if (!artifactStore.statToolResultArtifact) {
            throw new ZCodeAttachmentFaultError(ZCODE_ATTACHMENT_FAULT_CODES.statUnsupported);
          }
          const result = await artifactStore.statToolResultArtifact({
            uri: artifactUri,
            trace: traceContext,
          });
          // 根因：此前直接返回 artifact 文件大小（data URL 文本长度，约为原图的 4/3）和文件自身的
          // contentType（text/plain）。Share 预检拿它和行里记录的原始字节数比较，所有经 artifact
          // 保存的附件都被误判为「在分享前发生变化」而跳过，接近上限的附件还会被误判为超限。
          // 上传附件一律按 data URL 落盘；不是 data URL 时与读取路径一样按无效 artifact 处理。
          if (result.dataUrlPayloadBytes === undefined) {
            throw new Error("fault.attachment.previewArtifactInvalid");
          }
          return {
            totalBytes: result.dataUrlPayloadBytes,
            mediaType,
            ...(result.mtimeMs === undefined ? {} : { mtimeMs: result.mtimeMs }),
          };
        }
        const result = await fileSystemPort.stat({ path: ref, trace: traceContext });
        if (result.kind !== "file") {
          // Directory/symlink/gone each means "this attachment is no longer a shareable file": raise with a stable code
          // so the share precheck classifies deterministically instead of guessing from error text.
          throw new ZCodeAttachmentFaultError(ZCODE_ATTACHMENT_FAULT_CODES.statNotFile);
        }
        return {
          totalBytes: result.sizeBytes,
          mediaType,
          ...(result.mtimeMs === undefined ? {} : { mtimeMs: result.mtimeMs }),
        };
      },
      resolvePromptAttachmentPreviewSource: async (input) => {
        const resolved = await resolvePromptAttachment(input);
        if (!resolved.mediaType.startsWith("video/")) return { kind: "chunked" };
        if (resolved.artifactUri) {
          if (!artifactStore.ensureMediaAttachmentPath) return { kind: "chunked" };
          try {
            const materialized = await artifactStore.ensureMediaAttachmentPath({
              uri: resolved.artifactUri,
              mediaType: resolved.mediaType,
            });
            if (materialized.status === "ready" && materialized.path.trim()) {
              return {
                kind: "local_path",
                path: materialized.path,
                mediaType: resolved.mediaType,
              };
            }
          } catch {
            // The artifact remains the immutable fact; a derived-file failure only lets the gateway fall back to artifact chunks.
          }
          return { kind: "chunked" };
        }
        if (isAbsolute(resolved.ref)) {
          return {
            kind: "local_path",
            path: resolved.ref,
            mediaType: resolved.mediaType,
          };
        }
        return { kind: "chunked" };
      },
      ...sessionFacade,
      close: async () => {
        try {
          // 先关闭 manager 准入并等后台根中断落盘，再让发起会话关闭其拥有的共享存储。
          try {
            await standaloneSessionControl?.close();
          } finally {
            await closeSession?.();
          }
        } finally {
          try {
            providerModelRuntime?.dispose();
          } finally {
            try {
              await modelTelemetry.shutdown();
            } catch (error) {
              // 遥测失败不表示 session 仍占用运行资源，也不能覆盖真正的关闭错误。
              logger.warn("Session telemetry shutdown failed", {
                event: "session.telemetry_shutdown.failed",
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
        }
      },
      ...workflowFacade,
      ...scriptWorkflowFacade,
      // The dwf event log read surface. An OPTIONAL capability: without the journal the whole run service is not constructed,
      // this method is absent with it, and the v4 gateway returns a structured capability-unsupported error -- "no events" vs
      // "this session lacks the capability" must be distinguishable by the renderer.
      ...(dynamicWorkflowRunPort === undefined
        ? {}
        : {
            listDynamicWorkflowRunEvents: async (input: {
              runId: string;
              afterSequence?: number;
              limit?: number;
              maxBytes?: number;
            }) =>
              dynamicWorkflowRunPort.listEvents(input.runId, {
                ...(input.afterSequence === undefined
                  ? {}
                  : { afterSequence: input.afterSequence }),
                ...(input.limit === undefined ? {} : { limit: input.limit }),
                ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
              }),
          }),
      // The workflow run's USER-FACING ARTIFACT read surface. Three registered together,
      // absent together: three slices of one journal read surface; partial presence would hand the UI a side panel with a card
      // that cannot open. All three port members are optional (stub ports skip), hence per-member probes.
      // Terminology: artifact = the output the script published to the user, NOT the port's output (top-level return value).
      ...(dynamicWorkflowRunPort === undefined ||
      typeof dynamicWorkflowRunPort.listArtifacts !== "function" ||
      typeof dynamicWorkflowRunPort.listArtifactItems !== "function" ||
      typeof dynamicWorkflowRunPort.readArtifact !== "function"
        ? {}
        : {
            listDynamicWorkflowRunArtifacts: async (input: { runId: string }) =>
              dynamicWorkflowRunPort.listArtifacts!(input.runId),
            listDynamicWorkflowRunArtifactItems: async (input: {
              runId: string;
              artifactId: string;
              afterSequence?: number;
              limit: number;
              maxBytes: number;
              fields?: readonly string[];
            }) =>
              dynamicWorkflowRunPort.listArtifactItems!(input.runId, input.artifactId, {
                ...(input.afterSequence === undefined
                  ? {}
                  : { afterSequence: input.afterSequence }),
                limit: input.limit,
                maxBytes: input.maxBytes,
                ...(input.fields === undefined ? {} : { fields: input.fields }),
              }),
            readDynamicWorkflowRunArtifact: async (input: {
              runId: string;
              artifactId: string;
              version: number;
            }) =>
              dynamicWorkflowRunPort.readArtifact!(input.runId, input.artifactId, input.version),
          }),
      // Workspace transcript of a workflow run: the two register and vanish together, same reason
      // as the artifact trio.
      ...(dynamicWorkflowRunPort === undefined ||
      typeof dynamicWorkflowRunPort.listWorkspaceNodes !== "function" ||
      typeof dynamicWorkflowRunPort.readWorkspaceNodeResult !== "function"
        ? {}
        : {
            listDynamicWorkflowRunWorkspaceNodes: async (input: { runId: string }) =>
              dynamicWorkflowRunPort.listWorkspaceNodes!(input.runId),
            readDynamicWorkflowRunNodeResult: async (input: {
              runId: string;
              siteId: string;
              ordinal: number;
              maxBytes: number;
            }) =>
              dynamicWorkflowRunPort.readWorkspaceNodeResult!(
                input.runId,
                input.siteId,
                input.ordinal,
                { maxBytes: input.maxBytes },
              ),
          }),
      // A dwf run's session-level lifecycle read surface (in-flight count + settlement subscription). Consumer: the host provider registry's
      // safety boundary: subagents share this session's live adapter; replacing the registry during an in-flight run would dispose
      // their bound per-request resources. Absence condition as above.
      ...(dynamicWorkflowRunPort === undefined ? {} : {}),
      // The dwf run enumeration surface (post-restart discovery). Same absence condition; the port's listRunsForSession
      // is an optional member -- without the method, this capability is not registered either.
      ...(dynamicWorkflowRunPort === undefined ||
      typeof dynamicWorkflowRunPort.listRunsForSession !== "function"
        ? {}
        : {
            listDynamicWorkflowRuns: async (input: { limit?: number }) =>
              dynamicWorkflowRunPort.listRunsForSession!(input.limit),
          }),
      ...(dynamicWorkflowRunPort?.getActivityHistory
        ? { getWorkflowActivityHistory: () => dynamicWorkflowRunPort.getActivityHistory!() }
        : {}),
      // Cold replay of workflow runs. Absence condition as above.
      ...(dynamicWorkflowRunPort === undefined ||
      typeof dynamicWorkflowRunPort.replayProgressForSession !== "function"
        ? {}
        : {
            replayDynamicWorkflowRuns: async (input: { excludeRunIds: ReadonlySet<string> }) =>
              dynamicWorkflowRunPort.replayProgressForSession!(input),
          }),
      // Resuming a dwf run. Absence condition as above; additionally the port resume is an
      // optional member (stub ports skip it) and the capability is not registered when the method
      // is missing - to the renderer, port-absent and method-absent are the same business fact.
      ...(dynamicWorkflowRunPort === undefined ||
      typeof dynamicWorkflowRunPort.resume !== "function"
        ? {}
        : {
            resumeWorkflowRun: async (input: { workId: string; name?: string }) => {
              const result = await dynamicWorkflowRunPort.resume!(input.workId);
              if (result.ok) {
                // Re-arming the tracker must follow a successful resume immediately: registry entry (reclaim guard), backgroundWorks
                // entry (cancellable), terminal notification. port.resume has already replaced the registry entry,
                // so the waiter hangs on the new settlement promise (run service header, invariant 5).
                await getRuntime().trackResumedDynamicWorkflowRun({
                  runId: result.runId,
                  ...(result.toolCallId === undefined ? {} : { toolCallId: result.toolCallId }),
                  ...(input.name === undefined ? {} : { name: input.name }),
                  traceContext,
                });
              }
              return result;
            },
          }),
      // The hub directly launching a saved workflow. Same capability-absence rule as the
      // resumeWorkflowRun family: with the whole dwf port absent (stub/unit-test hosts) do not register -- the GUI gets
      // capability-unsupported and shows it as-is, instead of misreading "direct launch unsupported" as a failed launch.
      // Isomorphic to the /goal control turn: first the unified user-execution boundary (else shell selection is empty before the first
      // persistence and cold recovery falls back to legacy), then runtime resolve + validate + compile + launch turn + submit.
      ...(dynamicWorkflowRunPort === undefined
        ? {}
        : {
            startSavedWorkflow: async (input: {
              name: string;
              scope?: "project" | "global";
              args?: Record<string, unknown>;
            }) => {
              await prepareUserExecutionBoundary({ traceContext });
              return await getRuntime().startSavedWorkflowRun({ ...input, traceContext });
            },
          }),
      // The GUI "configure". It
      // reuses the predecessor's script, so the port must amend AND read the script back; lacking either, do not register -- the GUI gets capability-unsupported.
      // Same user-execution boundary as startSavedWorkflow: a cold-recovered session restores the Session boundary before the settings turn lands.
      ...(dynamicWorkflowRunPort === undefined ||
      typeof dynamicWorkflowRunPort.amend !== "function" ||
      typeof dynamicWorkflowRunPort.getScript !== "function"
        ? {}
        : {
            amendWorkflowRunSettings: async (
              input: Omit<AmendWorkflowRunSettingsInput, "traceContext">,
            ) => {
              await prepareUserExecutionBoundary({ traceContext });
              return await getRuntime().amendWorkflowRunSettings({ ...input, traceContext });
            },
          }),
      ...createPluginFacadeForApp({ configResult, options, workingDirectory }),
      getPluginReferenceCatalog: () => pluginReferenceCatalog,
      getSkillCatalog: async () => {
        // The skill catalog belongs to context-init results. Cold recovery must restore the Session boundary first, then read
        // the NEW runtime's snapshot; never scan independently with the old cwd after resume.
        await prepareUserExecutionBoundary({ traceContext });
        return await getRuntime().getSkillCatalog(traceContext);
      },
      resume: resumeFromStore,
      ...inputFacade,
    };
    standaloneSessionControl?.attachRoot(app, standaloneRootProvenance);
    return app;
  } catch (error) {
    await standaloneSessionControl?.close();
    mcpConfigurationSource?.close();
    // 启动失败时 runtime 不会关闭端口；等获取完成后释放目录引用。
    void skillCatalogPending?.then(
      (port) => port.close(),
      () => undefined,
    );
    providerModelRuntime?.dispose();
    void modelTelemetry.shutdown().catch(() => undefined);
    void ownedNodeReplBrowserBroker?.close();
    startupTimer.fail("ZCode app startup failed", error, {
      context: { sessionId, workingDirectory },
      event: "bootstrap.app.startup.failed",
      stage: "total",
    });
    throw error;
  }
}
