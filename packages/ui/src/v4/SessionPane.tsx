import { GitBranchActionsHost } from "@/GitBranchSwitcher.js";
import { completeNewModelSelection } from "@zcode/provider";
import { useSubagents } from "@/hooks/useSubagents.js";
import { ToolPresentationCapabilitiesProvider } from "@/ToolCallBlocks/presentationCapabilities.js";
import { V4_PRIMARY_PANE_ID } from "@/v4/paneLayoutStore.js";
import { useConfirmDialog } from "@/hooks/useConfirmDialog.js";
import { useSessionRuntimeRestart } from "@/app-shell/useWorkspaceSessionReload.js";
import { isRequestVerificationConfigNetworkError } from "@/request-security-edition/errors.js";
import { useShallow } from "zustand/react/shallow";
import { remoteHostIdFromWorkspaceIdentity } from "@zcode/shared";
import { useRemoteConversationAvailable } from "@/v4/RemoteConversationAvailability.js";
import {
  createRemoteWorkspaceDisconnectedError,
  getRemoteConnectionFailureCode,
} from "@/lib/remoteWorkspaceServiceError.js";
import { buildConversationShareItems } from "@/v4/conversationShareItems.js";
import { resolveSelectionSideInheritedModel } from "@/lib/selectionSideInheritedModel.js";
import { useStartPlanRecommendation } from "@/hooks/useStartPlanRecommendation.js";
import type { SessionCreateSource } from "@zcode/shared";
import { reportSessionCreate } from "@/lib/sessionCreateTelemetry.js";
import { getLocalTtftObserver } from "@/v4/telemetry/local-ttft/contract.js";
import { BotGroupDeliveryProvider } from "@/v4/BotGroupDeliveryAction.js";
/* oxlint-disable eslint(max-lines) -- SessionPane is the single-pane vertical slice owning command orchestration (subscribe/send/stop/fork/edit/retry/queue/slash), same granularity as the old ChatView; HEAD already exceeds the limit (693 by count) and splitting the command groups would break the dispatchCommand/snapshotRef closure discipline. */
import { useOptionalProjectDirectoryActions } from "@/project-sidebar/index.js";
import { useIsOfficeMode } from "@/hooks/useInterfaceMode.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Hand } from "lucide-react";
import {
  BUILTIN_MODEL_PROVIDER_IDS,
  buildCustomSupplierKey,
  isRemoteWorkspaceIdentity,
  ZCODE_AGENT_PROVIDER,
} from "@zcode/shared";
import { TID_CHAT_EMPTY, TID_V4_SESSION_PANE, testId } from "@zcode/shared/test-ids";
import type {
  ConversationShareAccessMode,
  ConversationShareTtlOptions,
  GitChangeSourceId,
  HighspeedCardSnapshot,
  HighspeedPrepareTurnResult,
  GitRepositorySummary,
  ModelSelection,
  ZCodeProvider,
  ZCodeTaskChangeSummary,
} from "@zcode/shared";
import type {
  AttachmentRef,
  CommandAck,
  CommandEnvelope,
  CommandType,
  ConversationSnapshot,
  ConversationRowTarget,
  SessionErrorInfo,
  SessionModelTransition,
  V4ConversationFileChangesResult,
} from "@zcode/shared/zcode-protocol-v4";
import { submissionModeSchema } from "@zcode/shared/zcode-protocol-v4";
import { logger } from "@/logger.js";
import {
  PluginUiSessionProvider,
  registerPluginUiPaneSession,
  useOpenPluginUi,
} from "@/plugin-ui/index.js";
import { useExtensionWorkbenchPane } from "@/extension-slots/index.js";
import {
  getConversationShareErrorDetails,
  resolveConversationShareFallbackIssueCode,
  resolveConversationSharePublishErrorMessageId,
  sanitizeConversationShareWarnings,
} from "@/lib/conversationShareError.js";
import { localizeConversationShareUrl } from "@zcode/shared";
import { resolveConversationSharePublishTtlMs } from "@/conversation-share-interaction/ConversationShareExpiryPicker.js";
import type {
  ConversationShareAllowedArtifact,
  ConversationShareTurnPreflightResult,
  ImportedConversationShare,
} from "@zcode/services";
import { useCodingPlanBillingDiscountFromService } from "@/CodingPlanBillingDiscount.js";
import { toast } from "@/components/ui/toast.js";
import { cn } from "@/components/lib/utils.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import type { CodeViewerSource } from "@/lib/codeViewer.js";
import type { OpenAutomationsMain } from "@/lib/taskNavigationHistory.js";
import { WORKSPACE_FILE_DRAG_MIME } from "@/lib/workspaceFileDrag.js";
import { buildChatSessionScrollMemoryKey } from "@/lib/chatSessionScrollMemory.js";
import type { MessageFileLinkTarget } from "@/components/ai-elements/message.js";
import { useServices } from "@/hooks/useServices.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { browserGlobalNoticeStore } from "@/global-notice/globalNoticeStore.js";
import {
  HIGHSPEED_SEND_WAIT_BUDGET_MS,
  prepareHighspeedSendContext,
  readRegularTpsWithinSendBudget,
  resolveHighspeedPrepareSelection,
  type HighspeedSendContext,
  type HighspeedTurnPreparer,
} from "@/highspeed/highspeedSend.js";
import {
  calculateHighspeedSavedDurationFromMetrics,
  readHighspeedRegularTpsFromHealth,
} from "@/highspeed/highspeedSavedTime.js";
import { buildHighspeedShareNotice } from "@/highspeed/highspeedShare.js";
import {
  findTurnHeaderBySourceCommandId,
  findUserInputBySourceCommandId,
  listHighspeedInputRows,
} from "@/highspeed/highspeedConversationRows.js";
import {
  claimHighspeedCardAutoShare,
  claimHighspeedHealthyAttempt,
  releaseHighspeedHealthyAttempt,
  resetHighspeedHealthyAttempts,
  completeHighspeedTurn,
  discardHighspeedTurn,
  getHighspeedCardTps,
  getHighspeedSessionDependencies,
  hydrateHighspeedTurnsFromTranscript,
  listExpiredHighspeedCardsAwaitingTps,
  listHighspeedCardAutoShareCandidates,
  listHighspeedTurnsAwaitingMetricsPersistence,
  listPendingHighspeedTurns,
  markHighspeedCardAutoShared,
  markHighspeedTurnMetricsPersisted,
  recordHighspeedTurn,
  resolveNextHighspeedAutoShareAt,
  setHighspeedCardTps,
  subscribeHighspeedTurns,
} from "@/highspeed/highspeedTurnStore.js";
import {
  claimHighspeedCardInvalidation,
  claimHighspeedFallbackToast,
  releaseHighspeedCardInvalidation,
} from "@/highspeed/highspeedToastClaims.js";
import {
  collectHighspeedCardShareBlockers,
  listHighspeedCardsAwaitingAutoShare,
} from "@/highspeed/highspeedShareDiagnostics.js";
import type { SessionOpenTrigger } from "@/lib/sessionOpenArmsTelemetry.js";
import { useDynamicWorkflowAvailability } from "@/hooks/useDynamicWorkflowAvailability.js";
import { resolveWorkflowResumeHandler } from "@/v4/workflowResumeGate.js";
import {
  workflowSessionModelOf,
  type WorkflowRunSettingsChange,
} from "@/components/workflow-timeline/workflowRunSettings.js";
import { useWorkflowRunJournalSummaries } from "@/hooks/useWorkflowRunJournalSummaries.js";
import { usePlanIdentitySnapshot } from "@/hooks/usePlanIdentitySnapshot.js";
import { useBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import { selectGenUiModelContext } from "@zcode/shared/gen-ui";
import { useWorkspaceHomePath } from "@/hooks/useWorkspaceHomePath.js";
import { prepareWorkspaceWithZCodeSessionService } from "@/hooks/useWorkspacePrepare.js";
import {
  createCodingPlanFunnelContext,
  resolveCodingPlanEntryPlanState,
} from "@/lib/codingPlanFunnelTelemetry.js";
import { decodeCustomModelValue, encodeCustomModelValue } from "@/lib/zcodeCustomModelValue.js";
import { parseModelPickerValue } from "@/lib/zcodeSessionProjection.js";
import { prepareComposerRecentReceipt } from "@/lib/composerRecent.js";
import { useComposerClientNamespace } from "@/hooks/useServices.js";
import {
  readPendingTaskDraft,
  resolveComposerScope,
  composerScopeKey,
} from "@/v4/composer/composerDraftStore.js";
import { resolveProviderLabel } from "@/lib/registryProviderView.js";
import { resolveEntitledAccountProviderAccess } from "@/lib/accountProviderAccess.js";
import { getProviderSettingsSnapshot } from "@/lib/providerSettingsSnapshot.js";
import {
  buildDraftCreateConfigPayload,
  useDraftConfigControl,
} from "@/v4/composer/useDraftConfigControl.js";
import { resolveDraftModelMigrationNoticeText } from "@/v4/composer/draftModelMigration.js";
import type { ModelSelectionSource } from "@/v4/composer/V4ComposerToolbar.js";
import { formatModelChangeLabel } from "@/v4/composer/modelTriggerDisplay.js";
import { resolveAppFollowupMode } from "@/v4/composer/followupModeSettings.js";
import {
  createComposerSubmissionConfig,
  resolveSessionModelUnavailable,
  type ComposerSubmissionConfig,
} from "@/v4/composer/composerSubmissionConfig.js";
import { useDraftSessionPrewarm } from "@/v4/composer/useDraftSessionPrewarm.js";
import { projectSessionConfigToTaskConfigOptions } from "@/v4/composer/sessionConfigTaskCache.js";
import { useDraftRuntimeRebuildGate } from "@/v4/composer/useDraftRuntimeRebuildGate.js";
import { useDraftModelReadinessGate } from "@/v4/composer/useDraftModelReadinessGate.js";
import { useSettings } from "@/hooks/useSettingService.js";
import { useZCodeStoreWithDefault } from "@/store/StoreProvider.js";
import { useZCodeSessionStore } from "@/store/zcodeSessionStore.js";
import {
  DEFAULT_CONVERSATION_SHARE_ACCESS_MODE,
  DEFAULT_CONVERSATION_SHARE_DOCK_STATE,
  getConversationShareDockState,
  getConversationShareSelectedProductTurnIds,
  useConversationShareSelectionStore,
  type ConversationShareDisplayWarnings,
} from "@/store/conversationShareSelectionStore.js";
import {
  ConversationComposer,
  type ConversationComposerSendOptions,
  type ConversationComposerSendResult,
} from "@/v4/ConversationComposer.js";
import {
  useConversationDropTarget,
  type RegisterConversationDropTarget,
  type ConversationDropTargetController,
} from "@/v4/composer/conversationDropTarget.js";
import { shouldIgnoreEscapeForStopGeneration } from "@/v4/composer/escapeStop.js";
import {
  ComposerEditBar,
  composerEditSessionKey,
  getComposerEditSession,
  useComposerEditMode,
  useComposerEditStore,
  type ComposerEditSession,
  useQueueConfigApplyPrompt,
} from "@/composer-edit-mode/index.js";
import { ConversationFileRewindDialog } from "@/v4/ConversationFileRewindDialog.js";
import { useConversationPanePresentation } from "@/side-pane-full-view/index.js";
import { ConversationDraftEmptyState } from "@/v4/ConversationDraftEmptyState.js";
import { ConversationDraftSuggestedPromptsContainer } from "@/v4/ConversationDraftSuggestedPromptsContainer.js";
import { ConversationHeader, type PaneWorkspaceBadge } from "@/v4/ConversationHeader.js";
import { ConversationQueuePanel } from "@/v4/ConversationQueuePanel.js";
import { projectPendingGuideQueue } from "@/v4/pendingGuideProjection.js";
import { ConversationQuotaBanner } from "@/v4/ConversationQuotaBanner.js";
import { PendingCommandRecoveryBanner } from "@/v4/PendingCommandRecoveryBanner.js";
import { AgentRuntimeExitBanner, useAgentRuntimeExitNotice } from "@/v4/AgentRuntimeExitBanner.js";
import { ComposerStatusRow, ConversationStatusPanel } from "@/v4/ConversationStatusPanel.js";
import { SessionSubscriptionErrorPanel } from "@/v4/SessionSubscriptionErrorPanel.js";
import { ConversationTimeline } from "@/v4/ConversationTimeline.js";
import type { ConversationLatestTurnSummary } from "@/v4/conversationTimelineLiveTail.js";
import { ConversationShareImportNotice } from "@/v4/ConversationShareImportNotice.js";
import { ConversationShareConfirmationDock } from "@/v4/ConversationShareConfirmationDock.js";
import { ConversationShareSuccessDock } from "@/v4/ConversationShareSuccessDock.js";
import {
  ConversationSharePreflightStatus,
  type ConversationSharePreflightState,
} from "@/conversation-share-interaction/ConversationSharePreflightStatus.js";
import { ConversationShareSelectionPanel } from "@/v4/ConversationShareSelectionPanel.js";
import { ConversationSharePopover } from "@/conversation-share-interaction/ConversationSharePopover.js";
import {
  conversationSharePreflightCacheKey,
  conversationShareTurnFingerprint,
  dedupeConversationShareIssues,
  aggregateConversationShareBlockingIssues,
  getMissingConversationSharePreflightTurnIds,
} from "@/conversation-share-interaction/conversationSharePreflightCache.js";
import { createConversationSharePreflightResponseHandlers } from "@/conversation-share-interaction/conversationSharePreflightResponse.js";
import { scheduleConversationSharePreflightRequest } from "@/conversation-share-interaction/conversationSharePreflightRequest.js";
import { ConversationBottomDockTransition } from "@/v4/ConversationBottomDockTransition.js";
import {
  ensureConversationShareAttempt,
  retainConversationShareAttemptAfterFailure,
} from "@/v4/conversationShareAttempt.js";
import { resolveConversationSelectionTooltipEnabled } from "@/v4/conversationShareModePolicy.js";
import { buildConversationTurnRenderUnits } from "@/v4/conversationTurnRenderUnits.js";
import { SessionPluginReferenceIconBoundary } from "@/v4/SessionPluginReferenceIconProvider.js";
import type { ConversationStatusPanelWorkflowRunTarget } from "@/v4/conversationStatusPanelModel.js";
import {
  buildWorkflowRunByRunId,
  buildWorkflowSaveCandidatesByRunId,
  buildWorkflowRunByToolCallId,
  buildWorkflowRunPendingQuestionsByRunId,
  buildWorkflowFillGraphByRunId,
  buildWorkflowGraphByToolCallId,
  selectWorkflowJoinRowsInPartition,
} from "@/v4/workflowRunCardJoin.js";
import { buildWorkflowDraftByToolCallId } from "@/v4/workflowDraftJoin.js";
import {
  WORKFLOW_RUN_DIRECTORY_LIMIT,
  countEndedWorkflowRuns,
  workflowRunDirectoryRefreshKey,
} from "@/v4/workflowRunDirectoryModel.js";
import {
  getConversationRowsPartition,
  hasOlderRows,
  requiresAcceptedInputProjection,
  shouldAutoLoadIncompleteLeadingTurn,
} from "@/v4/conversationProjectionStore.js";
import type {
  ConversationFileChangesRequestOptions,
  ConversationRowRenderContext,
} from "@/v4/conversationRowContext.js";
import type { AssistantPreviewCardsAutoOpenRequest } from "@/lib/assistantPreviewCards.js";
import {
  advanceAssistantPreviewPptxAutoOpenGate,
  createAssistantPreviewPptxAutoOpenGateState,
  resolveLatestCompletedAssistantPreviewTurn,
  type AssistantPreviewPptxAutoOpenTarget,
} from "@/v4/assistantPreviewPptxAutoOpen.js";
import {
  hasPluginReferenceRowsInPartition,
  isSessionPluginCatalogReady,
} from "@/v4/pluginReferenceIconProjection.js";
import { shouldResyncForStaleAuthority } from "@/v4/staleAuthorityRecovery.js";
import { createCommandEnvelope } from "@/v4/commandFactory.js";
import { ForkDestinationContext, useTaskWorktreePlacement } from "@/managed-worktrees/index.js";
import { useWorktreeSupport } from "@/managed-worktrees/index.js";
import { useSelectionCommentSupport } from "@/selection-comment/index.js";
import { formatManagedWorktreeError } from "@/managed-worktrees/index.js";
import { createConfigCommandBarrier } from "@/v4/configCommandBarrier.js";
import { recordV4CommandAck } from "@/v4/commandAckObservability.js";
import { pendingCommandRegistry } from "@/v4/pendingCommandRegistry.js";
import type {
  ChatSearchResultHighlightRequest,
  ConversationFindMatchState,
} from "@/v4/legacyChatViewTypes.js";
import type { SessionLease } from "@/v4/sessionDataLayer.js";
import { V4InteractionDialogs } from "@/v4/V4InteractionDialogs.js";
import {
  useScopedConversationTelemetryForegroundEnabled,
  useScopedConversationTelemetrySupervisor,
} from "@/v4/telemetry/ConversationTelemetryAttachment.js";
import type { ConversationPromptTelemetrySeed } from "@/v4/telemetry/conversationTelemetrySupervisor.js";
import {
  buildConversationRewindTelemetryEvent,
  resolveConversationRewindTarget,
  resolveSendAckSettlement,
} from "@/v4/telemetry/conversationTelemetrySupervisor.js";
import { reportAppTelemetryEvent } from "@/lib/appTelemetry.js";
import { useSessionSubscriptionErrorTelemetry } from "@/v4/telemetry/useSessionSubscriptionErrorTelemetry.js";
import { useSessionOpenArmsTelemetry } from "@/v4/telemetry/useSessionOpenArmsTelemetry.js";
import {
  parseV4VisibleSlashCommand,
  parseSelectionSideSlashCommand,
  type V4VisibleSlashCommand,
} from "@/v4/slashCommands.js";
import { useSlashCommands } from "@/hooks/useSlashCommands.js";
import { useV4Conversation } from "@/v4/V4ConversationContext.js";
import { useConversationProjection } from "@/v4/useConversationProjection.js";
import { usePendingCommandRecovery } from "@/v4/usePendingCommandRecovery.js";
import { useV4SessionQuotaBanner } from "@/v4/useV4SessionQuotaBanner.js";
import { resolveMcpUnavailableNoticeInPartition } from "@/v4/mcpUnavailableBannerNotice.js";
import { shouldFocusTimelineAfterComposerSend } from "@/v4/promptScrollFocusPolicy.js";
import {
  hasChatLoadingBlockingActiveWork,
  hasChatLoadingBlockingInteraction,
} from "@/v4/chatLoadingVisibility.js";
import type { ZCodeUiError } from "@/lib/zcodeUiError.js";
import {
  isModelNotInRegistryError,
  type ChatErrorBannerModelConfigTarget,
} from "@/ChatErrorBanner.js";
import { isProviderNotReadyError } from "@/lib/chatPrepareError.js";
import { useOptionalCodingPlanUpgradeDialog } from "@/settings/CodingPlanUpgradeDialogProvider.js";
import { setPendingSettingsSectionIntent } from "@/lib/settingsNavigation.js";
import { useOptionalTabStore } from "@/store/TabStoreProvider.js";
import { useIsMobileTextInputViewport } from "@/lib/mobileTextInput.js";
import type {
  OpenPlanDetailSideTabRequest,
  OpenScopedPlanDetailSideTabRequest,
  OpenWorkflowRunSideTabRequest,
  OpenWorkflowRunDirectorySideTabRequest,
  OpenScopedWorkflowActorSessionSideTabRequest,
  OpenScopedWorkflowArtifactSideTabRequest,
  OpenScopedWorkflowRunSideTabRequest,
  OpenWorkflowActorSessionSideTabRequest,
  OpenWorkflowArtifactSideTabRequest,
  OpenScopedWorkflowRunDirectorySideTabRequest,
  OpenScopedWorkflowWorkspaceSideTabRequest,
  OpenWorkflowWorkspaceSideTabRequest,
  OpenScopedSubagentSideTabRequest,
  OpenBackgroundBashSideTabRequest,
  OpenScopedSubagentDirectorySideTabRequest,
  OpenSelectionSideChatRequest,
  SyncSubagentSessionTabsRequest,
  OpenSubagentSideTabRequest,
} from "@/lib/workspaceSidePane.js";
import {
  buildSelectionSideChatKey,
  clearSelectionSideChat,
  createSelectionSideChat,
  isSelectionSideChatBlocked,
  registerSelectionSideChatOpener,
  setSelectionSideChatBlocked,
  subscribeSelectionSideChatRuntime,
} from "@/lib/selectionSideChatRuntime.js";
import {
  normalizeSlashCommandValue,
  shouldOfferSideSlashCommand,
  type AppSlashCommand,
} from "@/slashCommandHelpers.js";
import {
  clearConversationSelectionReferenceScope,
  dispatchConversationSelectionAdd,
  type ConversationSelectionReference,
} from "@/lib/conversationSelectionReference.js";

export interface SessionPaneProps {
  paneId: string;
  sessionId: string | null;
  /** Low-traffic open entry, provided by the pane host; the default exists only for legacy callers. */
  openTrigger?: SessionOpenTrigger;
  rootSessionId?: string;
  /** Observer views such as the subagent side detail: no composer/input and no inline-edit commands. */
  readOnly?: boolean;
  /** Why the workspace is read-only; plain subagent observer views omit it to avoid a false stale-directory report. */
  readOnlyReason?: string;
  /** Explicit observer-view exception: the file summary may restore the workspace, but session editing stays disabled. */
  allowWorkspaceFileRewind?: boolean;
  /** Selection side pane: keeps the normal composer/tools but hides and disables edit/retry/fork/goal. */
  selectionSideChat?: boolean;
  /** Main-session selection actions are delivered only to the Side Pane's currently active auxiliary child. */
  activeSelectionSideChatSessionId?: string | null;
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string | null;
  /** Prompt-template telemetry currently covers Desktop only; Web/mobile remote keeps the UI behavior but does not fire the event. */
  isDesktop?: boolean;
  compactForRemoteControl?: boolean;
  provider?: ZCodeProvider;
  onSessionCreated?: (sessionId: string, origin?: "draft-promotion") => void;
  /** deleteSession: return to a draft after deleting the current session (the shell starts a fresh draft). */
  onSessionDeleted?: () => void;
  /** When a hidden side pane's child no longer exists, the host removes its tab. */
  onSelectionSideChatUnavailable?: () => void;
  /**
   * Focus layer: global shortcuts (Esc stop) and add-to-chat events route only to
   * the focused pane. Single-pane consumers (V4ChatPane) default to true.
   */
  focused?: boolean;
  /** With the side panel closed, the primary focused pane may receive pane-external Esc keys. */
  allowEscapeStopOutsidePane?: boolean;
  /**
   * Whether the pane is actually visible. Non-focused split panes still pass true; forceMounted hidden sidebar tabs pass false.
   * Affects foreground UI telemetry only, never the live subscription or background /event/report.
   */
  telemetryVisible?: boolean;
  /** Close this pane (non-primary panes only; closing a pane never stops the session). */
  onClosePane?: () => void;
  /** Ownership badge for cross-workspace panes (present when the pane workspace differs from the shell workspace). */
  workspaceBadge?: PaneWorkspaceBadge;
  /**
   * contextHeader above the draft composer (m5: workspace switcher + Git branch).
   * Constructed by the app shell (needs shell capabilities such as workspaceTabs / remote
   * connection callbacks); omitted on non-primary panes (workspace switching is a shell action).
   */
  draftComposerHeader?: ReactNode;
  /** The primary draft exposes its drop controller to the app-shell title bar; other panes consume it only on their own surface. */
  onDropTargetControllerChange?: RegisterConversationDropTarget;
  gitSummary?: GitRepositorySummary | null;
  gitDirtyFileCount?: number;
  gitWorktreeReviewSourceId?: GitChangeSourceId | null;
  gitWorktreeChangeSummary?: { added: number; removed: number } | null;
  activeTaskChangeSummary?: ZCodeTaskChangeSummary | null;
  onRefreshGit?: () => void;
  onOpenGitReview?: (sourceId?: GitChangeSourceId) => void;
  onOpenBrowserUrl?: (url: string) => void;
  onOpenAutomationsMain?: OpenAutomationsMain;
  onOpenCodeViewer?: (source: CodeViewerSource) => void;
  onAutoOpenAssistantPptx?: (request: AssistantPreviewCardsAutoOpenRequest) => void;
  onOpenFileLink?: (target: MessageFileLinkTarget) => void;
  onOpenBackgroundBash?: (request: OpenBackgroundBashSideTabRequest) => void;
  onOpenSubagentSession?: (request: OpenScopedSubagentSideTabRequest) => void;
  onOpenSubagentDirectory?: (request: OpenScopedSubagentDirectorySideTabRequest) => void;
  onSyncSubagentSessionTabs?: (request: SyncSubagentSessionTabsRequest) => void;
  onOpenSelectionSideChat?: (request: OpenSelectionSideChatRequest) => void;
  onOpenPlanDetail?: (request: OpenScopedPlanDetailSideTabRequest) => void;
  onOpenWorkflowRun?: (request: OpenScopedWorkflowRunSideTabRequest) => void;
  /** Notification-row artifact chip -> full-size viewer tab. */
  onOpenWorkflowArtifact?: (request: OpenScopedWorkflowArtifactSideTabRequest) => void;
  onOpenWorkflowRunDirectory?: (request: OpenScopedWorkflowRunDirectorySideTabRequest) => void;
  /** Subagent pill on a tool card -> transcript tab; same host handler as the detail page's subagent row. */
  onOpenWorkflowActorSession?: (request: OpenScopedWorkflowActorSessionSideTabRequest) => void;
  /** Script pill on a tool card -> script transcript tab; same host handler as the detail page's script row. */
  onOpenWorkflowWorkspace?: (request: OpenScopedWorkflowWorkspaceSideTabRequest) => void;
  conversationFindQuery?: string;
  conversationFindActiveIndex?: number;
  conversationFindNavigationRequestId?: number;
  onConversationFindMatchStateChange?: (state: ConversationFindMatchState) => void;
  searchResultHighlightRequest?: ChatSearchResultHighlightRequest | null;
  onSearchResultHighlightDone?: (requestId: number) => void;
}

const MOBILE_PLAN_INTERACTION_RECONCILE_DELAY_MS = 500;
function createSessionErrorKey(
  sessionId: string | null | undefined,
  error: SessionErrorInfo,
): string {
  return [
    sessionId?.trim() || "draft",
    error.code,
    error.at,
    error.message,
    error.traceId ?? "",
    error.detail ?? "",
  ].join(":");
}

const EMPTY_SUBAGENT_PROJECTION: NonNullable<ConversationSnapshot["subagents"]> = {
  revision: 0,
  childSessionIds: [],
  running: [],
  endedTotal: 0,
};

const MAX_CONVERSATION_FILE_CHANGES_CACHE_ENTRIES = 20;

function toComposerUiError(
  sessionId: string | null | undefined,
  error: SessionErrorInfo,
): ZCodeUiError {
  return {
    code: error.code,
    message: error.message,
    ...(error.traceId ? { traceId: error.traceId } : {}),
    ...(error.detail ? { detail: error.detail } : {}),
    ...(error.underlyingErrorMessage
      ? { underlyingErrorMessage: error.underlyingErrorMessage }
      : {}),
    ...(error.underlyingErrorDetail ? { underlyingErrorDetail: error.underlyingErrorDetail } : {}),
    // V4 snapshots already carry safe attribution; pass the attribution fields through so errors cluster by safe attribution.
    ...(error.attribution ? { attribution: error.attribution } : {}),
    ...(sessionId ? { taskId: sessionId } : {}),
  };
}

function submissionConfigFromCommand(
  type: CommandType,
  payload: Record<string, unknown>,
): ComposerSubmissionConfig | null {
  const candidate =
    type === "createSession"
      ? (payload.firstInput as Record<string, unknown> | undefined)
      : type === "sendText" || type === "sendGoalCommand"
        ? payload
        : undefined;
  if (!candidate?.modelSelection || !candidate.mode) return null;
  return {
    modelSelection: candidate.modelSelection as ComposerSubmissionConfig["modelSelection"],
    mode: candidate.mode as ComposerSubmissionConfig["mode"],
    planEnabled:
      typeof candidate.planEnabled === "boolean"
        ? candidate.planEnabled
        : candidate.mode === "plan",
  };
}

function isConversationFileDrag(dataTransfer: DataTransfer): boolean {
  const types = Array.from(dataTransfer.types);
  return (
    types.includes("Files") ||
    types.includes(WORKSPACE_FILE_DRAG_MIME) ||
    Array.from(dataTransfer.items ?? []).some((item) => item.kind === "file")
  );
}

/**
 * While editing a queued message the kind stays (docs/ui/composer-edit-mode.md): a goal item keeps /goal,
 * a plain item must not become a /goal command, or after the CLI's in-place replacement the consumption semantics diverge from the text the user sees.
 */
export function composerEditQueueKindMismatch(
  inputKind: ComposerEditSession["inputKind"],
  text: string,
): "goal" | "text" | null {
  const isGoal = parseV4VisibleSlashCommand(text.trim())?.kind === "sendGoalCommand";
  if (inputKind === "sendGoalCommand" && !isGoal) return "goal";
  if (inputKind === "sendText" && isGoal) return "text";
  return null;
}

/**
 * Highspeed send-origin pane binding (spec 9.2): frozen synchronously when the send is triggered; when prepare resolves,
 * use it to decide whether the pane still sits on the Task/draft owning this send, and whether to present the card here and register the activation.
 */
interface HighspeedPaneOrigin {
  sessionId: string | null;
  /** Pane-binding generation at send origin; draft first-send uses it to detect whether the pane ever left this draft. */
  paneBinding: number;
  draftId: string | null;
}

interface SessionPaneLeaseBinding {
  sessionId: string | null;
  layer: object;
  lease: SessionLease | null;
}

// The raw binding stays in this hook's scope; SessionPane event closures must never capture a stale owner.
export function useSessionPaneLease(sessionId: string | null, layer: object) {
  const [binding, setBinding] = useState<SessionPaneLeaseBinding>({
    sessionId,
    layer,
    lease: null,
  });
  if (binding.sessionId !== sessionId || binding.layer !== layer) {
    // Root cause: if a new session's first frame reads the old lease, stable callbacks capture the old snapshot/store,
    // and shared render closures across generations chain into a retention cycle. Tighten the owner first, then let the acquire effect take over.
    // Draft promotion keeps the same prewarm lease; the Composer is not remounted and the previous effect's resources are not released early.
    const promoted =
      binding.layer === layer &&
      binding.sessionId === null &&
      binding.lease?.sessionId === sessionId;
    const lease = promoted ? binding.lease : null;
    setBinding({ sessionId, layer, lease });
    return [lease, setBinding] as const;
  }
  return [binding.lease, setBinding] as const;
}

// The config reader captures only the config ref/model projection; reuse must not retain SessionPane's old lease.
function createSubmissionConfigReader(
  draftConfigRef: ReturnType<typeof useDraftConfigControl>["draftConfigRef"],
  modelSelectionView: Parameters<typeof createComposerSubmissionConfig>[1],
) {
  return () => createComposerSubmissionConfig(draftConfigRef.current, modelSelectionView);
}

function createDraftConfigReader(
  draftConfigRef: ReturnType<typeof useDraftConfigControl>["draftConfigRef"],
) {
  return () => {
    const config = draftConfigRef.current;
    const mode = submissionModeSchema.safeParse(config.mode);
    return {
      ...(mode.success ? { mode: mode.data } : {}),
      planEnabled: config.planEnabled ?? false,
      ...(config.modelSelection ? { modelSelection: config.modelSelection } : {}),
    };
  };
}

// Root cause: the cached agentColor used to retain SessionPane's old lease; the factory captures display data only.
function createAgentPresentationCapabilities(agents: ReturnType<typeof useSubagents>["agents"]) {
  return {
    agentColor: (name: string) => {
      const key = name.trim().toLowerCase();
      return agents.find(
        (agent) => agent.name.trim().toLowerCase() === key || agent.id.trim().toLowerCase() === key,
      )?.color;
    },
  };
}

/**
 * Single-pane vertical slice: subscribe -> render rows -> composer send/stop (06-ui, SessionPane).
 *
 * React performance (vercel-react-best-practices):
 * - Leaf components (Header/Timeline/QueuePanel/InputControls/Composer/GoalBanner) are memoized;
 * - long-lived callbacks are reused via standalone factories or useCallback and do not depend on high-frequency
 *   snapshots -- snapshot/composer text is read via refs, keeping callback identities stable across streaming
 *   deltas so memoized children never re-render needlessly;
 * - local input state for the model form lives in the child components, so typing never re-renders the whole pane.
 */
export function SessionPane({
  paneId,
  sessionId,
  openTrigger,
  rootSessionId,
  readOnly: workspaceReadOnly = false,
  readOnlyReason: workspaceReadOnlyReason,
  allowWorkspaceFileRewind = false,
  selectionSideChat = false,
  activeSelectionSideChatSessionId = null,
  workspacePath,
  workspaceIdentity,
  remoteSessionId,
  isDesktop = false,
  compactForRemoteControl = false,
  provider,
  onSessionCreated,
  onSelectionSideChatUnavailable,
  focused = true,
  allowEscapeStopOutsidePane = false,
  telemetryVisible = true,
  onClosePane,
  workspaceBadge,
  draftComposerHeader,
  onDropTargetControllerChange,
  gitSummary,
  gitDirtyFileCount,
  gitWorktreeReviewSourceId,
  gitWorktreeChangeSummary,
  activeTaskChangeSummary,
  onRefreshGit,
  onOpenGitReview,
  onOpenBrowserUrl,
  onOpenAutomationsMain,
  onOpenCodeViewer,
  onAutoOpenAssistantPptx,
  onOpenFileLink,
  onOpenSubagentSession,
  onOpenBackgroundBash,
  onOpenSubagentDirectory,
  onSyncSubagentSessionTabs,
  onOpenSelectionSideChat,
  onOpenPlanDetail,
  onOpenWorkflowRun,
  onOpenWorkflowArtifact,
  onOpenWorkflowRunDirectory,
  onOpenWorkflowActorSession,
  onOpenWorkflowWorkspace,
  conversationFindQuery = "",
  conversationFindActiveIndex = -1,
  conversationFindNavigationRequestId = 0,
  onConversationFindMatchStateChange,
  searchResultHighlightRequest,
  onSearchResultHighlightDone,
}: SessionPaneProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const remoteAvailable = useRemoteConversationAvailable();
  const {
    layer,
    sendCommand,
    attachmentPut,
    attachmentRead,
    attachmentReadRange,
    onRuntimeRestart,
    onRuntimeLifecycle,
    fileChanges,
    fileRewindPreview,
  } = useV4Conversation();
  const platform = useOptionalPlatform();
  const {
    conversationShareService,
    highspeedCardService,
    oauthService,
    modelSelectionService,
    usageStatsService,
    zcodeSessionService,
    zcodeTaskService,
  } = useServices();
  const { intl, locale, localeResolved } = useZCodeIntl();
  const slashCommands = useSlashCommands(workspacePath, workspaceIdentity);
  const baseWorkspaceServices = useBaseWorkspaceServices();
  const composerClientNamespace = useComposerClientNamespace();
  const composerProjectId = useZCodeSessionStore(
    (store) => store.getWorkspaceState(workspacePath, workspaceIdentity).draftProjectId,
  );
  const draftWorktreeEnabled = useZCodeSessionStore((store) =>
    Boolean(store.getWorkspaceState(workspacePath, workspaceIdentity).draftWorktree),
  );
  const viewWorktreeCreation = useZCodeSessionStore((state) => state.viewWorktreeCreation);
  // After its worktree is deleted the task is read-only under the missing-workspace-directory rule (docs/git/worktree.md 3.12).
  const {
    cwd: sessionCwd,
    worktreeRoot: sessionWorktreeRoot,
    worktreeAvailable,
  } = useTaskWorktreePlacement({ workspacePath, workspaceIdentity, remoteSessionId, sessionId });
  const readOnly = workspaceReadOnly || !worktreeAvailable;
  const readOnlyReason =
    workspaceReadOnlyReason ??
    (worktreeAvailable
      ? undefined
      : intl.formatMessage({ id: "workspaceSidebar.unavailableLocalDirectory" }));
  const newTaskComposerScope = useMemo(
    () => resolveComposerScope(composerProjectId, workspaceIdentity, composerClientNamespace),
    [composerProjectId, workspaceIdentity, composerClientNamespace],
  );
  const composerDraftGeneration = useZCodeSessionStore(
    (store) => store.getWorkspaceState(workspacePath, workspaceIdentity).draftFocusVersion,
  );
  const pendingAtEntry = useMemo(() => {
    if (sessionId !== null || newTaskComposerScope.projectId !== null) return null;
    const pending = readPendingTaskDraft(newTaskComposerScope);
    return pending?.workspacePath === workspacePath && pending.commandId ? pending : null;
  }, [sessionId, workspacePath, newTaskComposerScope, composerDraftGeneration]);
  const [resolvedDraftCommand, setResolvedDraftCommand] = useState<string | null>(null);
  const recoveringDraft =
    pendingAtEntry?.commandId !== resolvedDraftCommand ? pendingAtEntry : null;
  const workspaceHomePath = useWorkspaceHomePath({
    workspacePath,
    workspaceIdentity,
    remoteSessionId,
  });
  // SessionPane already sits inside the target Workspace's ServiceProvider; subscribe to the
  // Host service directly instead of re-resolving workspace/remote routing in a view component.
  const conversationTelemetry = useScopedConversationTelemetrySupervisor({
    workspacePath,
    ...(workspaceIdentity ? { workspaceIdentity } : {}),
    ...(remoteSessionId ? { remoteSessionId } : {}),
  });
  const conversationTelemetryForegroundEnabled = useScopedConversationTelemetryForegroundEnabled({
    workspacePath,
    ...(workspaceIdentity ? { workspaceIdentity } : {}),
    ...(remoteSessionId ? { remoteSessionId } : {}),
  });
  const conversationTelemetryForegroundOwnerRef = useRef<object>({});
  useEffect(() => {
    if (
      !conversationTelemetry ||
      !conversationTelemetryForegroundEnabled ||
      !telemetryVisible ||
      !sessionId
    ) {
      return undefined;
    }
    return conversationTelemetry.attachForeground(
      conversationTelemetryForegroundOwnerRef.current,
      sessionId,
    );
  }, [conversationTelemetry, conversationTelemetryForegroundEnabled, sessionId, telemetryVisible]);
  const [lease, setLease] = useSessionPaneLease(sessionId, layer);
  const state = useConversationProjection(lease);
  const snapshot = state.snapshot;
  useEffect(() => {
    if (!lease || lease.sessionId !== sessionId || readOnly || selectionSideChat || !onRefreshGit)
      return;
    let previous = lease.store.getState();
    // File watching debounces for 60s, so a completed turn must refresh immediately; subscribe to the authoritative projection directly instead of React
    // batching, which can drop the running edge. Mount history, disconnects, and log generations only reset the baseline; they never pose as fresh completions.
    return lease.store.subscribe(() => {
      const next = lease.store.getState();
      const completed =
        previous.status === "live" &&
        next.status === "live" &&
        previous.snapshot?.sessionId === sessionId &&
        next.snapshot?.sessionId === sessionId &&
        previous.snapshot?.logEpoch === next.snapshot?.logEpoch &&
        previous.snapshot?.control.phase === "running" &&
        next.snapshot?.control.phase === "completedSuccess";
      previous = next;
      if (completed) {
        logger.debug("[v4-pane] full turn completed; refreshing git", { sessionId, workspacePath });
        onRefreshGit();
      }
    });
  }, [lease, onRefreshGit, readOnly, selectionSideChat, sessionId, workspacePath]);
  // The frozen-history + tail-turn partition (spec: docs/ui/chat-virtual-scroll.md, per-frame derivation cost):
  // every per-frame row scan below caches the history segment by its array identity and scans the tail turn only.
  const rowsPartition = snapshot ? getConversationRowsPartition(snapshot.rows.window) : null;
  const confirmLifecycleRecovery = useConfirmDialog();
  const taskRestart = useSessionRuntimeRestart(
    workspacePath,
    sessionId,
    remoteSessionId,
    workspaceIdentity,
  );
  const runtimeReady =
    sessionId === null ||
    (state.status === "live" &&
      state.projectionReady !== false &&
      (!state.lifecycle || state.lifecycle.state === "ready") &&
      snapshot?.sessionId === sessionId &&
      (!snapshot.runtimeInitialization || snapshot.runtimeInitialization.status === "ready"));
  const newlyCreatedSessionIdRef = useRef<string | null>(null);
  const shareDraft = useConversationShareSelectionStore((storeState) =>
    sessionId ? storeState.drafts[sessionId] : undefined,
  );
  const shareDockState = useConversationShareSelectionStore((storeState) =>
    sessionId ? storeState.dockStates[sessionId] : undefined,
  );
  const shareDock = shareDockState ?? DEFAULT_CONVERSATION_SHARE_DOCK_STATE;
  const shareTitle = shareDock.title ?? snapshot?.meta.title?.trim() ?? sessionId ?? "";
  const shareDisclosureAccepted = shareDock.disclosureAccepted;
  const sharePublishing = shareDock.publishing;
  const shareProgress = shareDock.progress;
  const shareCompletedArtifacts = shareDock.completedArtifacts;
  const shareTotalArtifacts = shareDock.totalArtifacts;
  const publishedShareUrl = shareDock.publishedShareUrl;
  const shareError = shareDock.error;
  const shareWarnings = shareDock.warnings;
  const shareActive = shareDraft?.open === true;
  // A pending draft's presence means scope editing is active; no second stage/view state to maintain.
  const shareSelectionPanelVisible = shareActive && shareDraft?.pendingExcludedRowIds != null;
  const closeShare = useConversationShareSelectionStore((value) => value.closeShare);
  const updateShareDockState = useConversationShareSelectionStore((value) => value.updateDockState);
  const confirmShareSelection = useConversationShareSelectionStore(
    (value) => value.confirmSelectionEdit,
  );
  const beginShareSelection = useConversationShareSelectionStore(
    (value) => value.beginSelectionEdit,
  );
  const syncAvailableTurns = useConversationShareSelectionStore(
    (value) => value.syncAvailableTurns,
  );
  const toggleShareRow = useConversationShareSelectionStore((value) => value.togglePendingRow);
  const setAllPendingShareRows = useConversationShareSelectionStore(
    (value) => value.setAllPendingRowsSelected,
  );
  const deselectShareProductTurn = useConversationShareSelectionStore(
    (value) => value.deselectProductTurn,
  );
  const setShareAccessMode = useConversationShareSelectionStore((value) => value.setAccessMode);
  const setShareTtlMs = useConversationShareSelectionStore((value) => value.setTtlMs);
  const cancelShareSelection = useConversationShareSelectionStore(
    (value) => value.cancelSelectionEdit,
  );
  const dismissShareSelectionPanel = useCallback(() => {
    if (sessionId) cancelShareSelection(sessionId);
  }, [sessionId, cancelShareSelection]);
  const pendingShareRowIds = useMemo(
    () =>
      new Set(
        (shareDraft?.availableRowIds ?? []).filter(
          (id) =>
            !(shareDraft?.pendingExcludedRowIds ?? shareDraft?.excludedRowIds ?? []).includes(id),
        ),
      ),
    [shareDraft],
  );
  const pendingShareTurnCount = useMemo(
    () =>
      new Set([...pendingShareRowIds].map((id) => shareDraft?.productTurnIdByRowId[id] ?? id)).size,
    [pendingShareRowIds, shareDraft],
  );
  const shareRenderUnits = useMemo(
    // No table is needed while share is closed; every text delta used to rebuild the full history and share summary.
    () => (shareActive ? buildConversationTurnRenderUnits(snapshot?.rows.window ?? []) : null),
    [shareActive, snapshot?.rows.window],
  );
  const shareItems = useMemo(
    () =>
      shareRenderUnits
        ? buildConversationShareItems(shareRenderUnits, {
            assistantEmptyPreview: intl.formatMessage({
              id: "chat.turnNavigator.emptyAssistant",
            }),
            assistantRunningPreview: intl.formatMessage({
              id: "chat.turnNavigator.runningAssistant",
            }),
            userFallbackPreview: intl.formatMessage({
              id: "chat.turnNavigator.userFallback",
            }),
          })
        : [],
    [intl, shareRenderUnits],
  );
  const eligibleShareItems = useMemo(
    () => shareItems.filter((item) => !item.isRunning),
    [shareItems],
  );
  useEffect(() => {
    if (!sessionId || !shareActive) return;
    const rowsById = new Map((snapshot?.rows.window ?? []).map((row) => [row.rowId, row]));
    syncAvailableTurns(
      sessionId,
      eligibleShareItems.flatMap((item) => {
        const productTurnId = rowsById.get(item.rowId)?.productTurnId;
        return productTurnId ? [{ rowId: item.rowId, productTurnId }] : [];
      }),
    );
  }, [eligibleShareItems, sessionId, shareActive, snapshot?.rows.window, syncAvailableTurns]);
  const selectedShareProductTurnIds = useMemo(
    () =>
      sessionId
        ? getConversationShareSelectedProductTurnIds(
            useConversationShareSelectionStore.getState(),
            sessionId,
          )
        : [],
    [sessionId, shareDraft],
  );
  const preflightShareProductTurnIds = useMemo(
    // The picker preflight reads the pending draft; cancelling returns to the confirmed selection without committing early.
    () =>
      sessionId
        ? getConversationShareSelectedProductTurnIds(
            useConversationShareSelectionStore.getState(),
            sessionId,
            "pending",
          )
        : [],
    [sessionId, shareDraft],
  );
  const sharePreflightMetaRef = useRef<{
    revision: number;
    logEpoch: string;
    capabilitiesFingerprint: string;
    supportedArtifactTypes: readonly ConversationShareAllowedArtifact[];
    /** TTL scope and publishing share one authority (local Host or remote Source Server), refreshed with the preflight. */
    ttlOptions?: ConversationShareTtlOptions;
  }>({
    revision: 0,
    logEpoch: "",
    capabilitiesFingerprint: "",
    supportedArtifactTypes: [],
  });
  const [sharePreflightVersion, setSharePreflightVersion] = useState(0);
  const selectedShareTurnFingerprints = useMemo(
    () =>
      new Map(
        preflightShareProductTurnIds.map((productTurnId) => [
          productTurnId,
          conversationShareTurnFingerprint(
            snapshot?.rows.window ?? [],
            productTurnId,
            workspacePath,
            {
              workspaceKey: workspaceIdentity?.trim() || workspacePath,
              remoteSessionId: remoteSessionId ?? "",
              sessionId: sessionId ?? "",
              revision: snapshot?.revision,
              logEpoch: snapshot?.logEpoch,
              capabilitiesFingerprint: sharePreflightMetaRef.current.capabilitiesFingerprint,
            },
          ),
        ]),
      ),
    [
      remoteSessionId,
      preflightShareProductTurnIds,
      sessionId,
      sharePreflightVersion,
      snapshot?.logEpoch,
      snapshot?.revision,
      snapshot?.rows.window,
      workspaceIdentity,
      workspacePath,
    ],
  );
  const eligibleShareProductTurnIds = useMemo(() => {
    if (eligibleShareItems.length === 0) return [];
    const rowsById = new Map((snapshot?.rows.window ?? []).map((row) => [row.rowId, row]));
    const seen = new Set<string>();
    return eligibleShareItems.flatMap((item) => {
      const productTurnId = rowsById.get(item.rowId)?.productTurnId;
      if (!productTurnId || seen.has(productTurnId)) return [];
      seen.add(productTurnId);
      return [productTurnId];
    });
  }, [eligibleShareItems, snapshot?.rows.window]);
  const sharePreflightCacheRef = useRef(new Map<string, ConversationShareTurnPreflightResult>());
  // Transport-class failures are cached per turn as blockers; a selection change alone cannot re-trigger the RPC.
  // Clear the cache and retry when the retry token changes so one network blip cannot strand the user at the selection step.
  const [sharePreflightRetryToken, setSharePreflightRetryToken] = useState(0);
  const sharePreflightScopeKey = `${workspaceIdentity?.trim() || workspacePath}\u0000${remoteSessionId ?? ""}\u0000${sessionId ?? ""}`;
  const sharePreflightScopeKeyRef = useRef<string | null>(null);
  const sharePreflightCacheKey = useCallback(
    (productTurnId: string) =>
      conversationSharePreflightCacheKey(sharePreflightScopeKey, productTurnId),
    [sharePreflightScopeKey],
  );
  const retrySharePreflight = useCallback(() => {
    for (const productTurnId of preflightShareProductTurnIds) {
      sharePreflightCacheRef.current.delete(sharePreflightCacheKey(productTurnId));
    }
    setSharePreflightRetryToken((token) => token + 1);
    setSharePreflightVersion((version) => version + 1);
  }, [preflightShareProductTurnIds, sharePreflightCacheKey]);
  const shareHydratedSessionRef = useRef<string | null>(null);
  const sharePreflight = useMemo<ConversationSharePreflightState>(() => {
    if (!shareActive || !sessionId || compactForRemoteControl) {
      return { status: "idle" };
    }
    if (preflightShareProductTurnIds.length === 0) {
      return { status: "idle" };
    }
    const entries = preflightShareProductTurnIds.map((productTurnId) => {
      const entry = sharePreflightCacheRef.current.get(sharePreflightCacheKey(productTurnId));
      return entry?.turnFingerprint === selectedShareTurnFingerprints.get(productTurnId)
        ? entry
        : undefined;
    });
    if (entries.some((entry) => entry === undefined)) {
      return { status: "checking" };
    }
    const resolvedEntries = entries.filter(
      (entry): entry is ConversationShareTurnPreflightResult => entry !== undefined,
    );
    return {
      status: "ready",
      ...sharePreflightMetaRef.current,
      blockingIssues: aggregateConversationShareBlockingIssues(resolvedEntries),
      skippableWarnings: dedupeConversationShareIssues(
        resolvedEntries.flatMap((entry) => entry.skippableWarnings),
      ),
      deferredIssues: dedupeConversationShareIssues(
        resolvedEntries.flatMap((entry) => entry.deferredIssues),
      ),
      turnResults: resolvedEntries,
    };
  }, [
    compactForRemoteControl,
    sessionId,
    preflightShareProductTurnIds,
    selectedShareTurnFingerprints,
    sharePreflightCacheKey,
    shareActive,
    sharePreflightVersion,
  ]);

  useEffect(() => {
    if (sharePreflightScopeKeyRef.current === sharePreflightScopeKey) return;
    sharePreflightScopeKeyRef.current = sharePreflightScopeKey;
    sharePreflightCacheRef.current.clear();
    sharePreflightMetaRef.current = {
      revision: 0,
      logEpoch: "",
      capabilitiesFingerprint: "",
      supportedArtifactTypes: [],
    };
    setSharePreflightVersion((version) => version + 1);
  }, [sharePreflightScopeKey]);

  useEffect(() => {
    if (shareActive && sessionId) return;
    sharePreflightCacheRef.current.clear();
    sharePreflightMetaRef.current = {
      revision: 0,
      logEpoch: "",
      capabilitiesFingerprint: "",
      supportedArtifactTypes: [],
    };
    setSharePreflightVersion((version) => version + 1);
  }, [sessionId, shareActive]);

  useEffect(() => {
    // Preflight results are cached per turn: select/cancel only re-aggregates the current selection; only a first-time addition or a turn-fingerprint
    // change triggers the RPC. Publishing still runs its own authoritative stat/read/SHA checks; this cache is never the final word.
    const requestScopeKey = sharePreflightScopeKey;
    if (
      !shareActive ||
      !sessionId ||
      compactForRemoteControl ||
      preflightShareProductTurnIds.length === 0
    ) {
      return undefined;
    }
    const missingProductTurnIds = getMissingConversationSharePreflightTurnIds(
      sharePreflightScopeKey,
      preflightShareProductTurnIds,
      sharePreflightCacheRef.current,
      selectedShareTurnFingerprints,
    );
    if (missingProductTurnIds.length === 0) return undefined;
    const requestRows = snapshot?.rows.window ?? [];
    return scheduleConversationSharePreflightRequest({
      request: () =>
        conversationShareService.preflight({
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
          ...(remoteSessionId ? { remoteSessionId } : {}),
          sessionId,
          selection: {
            kind: "productTurns",
            productTurnIds: missingProductTurnIds,
          },
        }),
      ...createConversationSharePreflightResponseHandlers({
        sessionId,
        workspacePath,
        workspaceIdentity,
        remoteSessionId,
        missingProductTurnIds,
        requestRows,
        selectedShareTurnFingerprints,
        sharePreflightCacheRef,
        sharePreflightMetaRef,
        sharePreflightCacheKey,
        isCurrent: () => shareActive && requestScopeKey === sharePreflightScopeKeyRef.current,
        onUpdated: () => setSharePreflightVersion((version) => version + 1),
      }),
    });
  }, [
    compactForRemoteControl,
    conversationShareService,
    remoteSessionId,
    preflightShareProductTurnIds,
    selectedShareTurnFingerprints,
    sharePreflightCacheKey,
    sharePreflightRetryToken,
    sharePreflightScopeKey,
    sessionId,
    shareActive,
    snapshot?.rows.window,
    workspaceIdentity,
    workspacePath,
  ]);
  const sessionLeaseReady = lease?.sessionId === sessionId;
  const shouldMeasureExistingSessionOpen =
    sessionLeaseReady && newlyCreatedSessionIdRef.current !== sessionId;
  useSessionOpenArmsTelemetry({
    sessionId,
    snapshot,
    openTiming: sessionLeaseReady ? state.openTiming : undefined,
    rendererTiming: sessionLeaseReady ? state.rendererTiming : undefined,
    openKind: sessionLeaseReady ? lease?.openKind : undefined,
    openTrigger,
    startedAt: sessionLeaseReady ? lease?.startedAt : undefined,
    status: state.status,
    lastError: state.lastError,
    enabled: shouldMeasureExistingSessionOpen,
    readOnly,
    reporter: platform,
  });
  useEffect(() => {
    const newlyCreatedSessionId = newlyCreatedSessionIdRef.current;
    if (newlyCreatedSessionId !== null && newlyCreatedSessionId !== sessionId) {
      newlyCreatedSessionIdRef.current = null;
    }
  }, [sessionId]);
  const mobilePlanInteractionReconcileTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  useEffect(() => {
    const timers = mobilePlanInteractionReconcileTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [lease, sessionId]);
  const handleMobilePlanInteractionAccepted = useCallback(
    (interactionId: string) => {
      if (!compactForRemoteControl || !lease) return;
      const timers = mobilePlanInteractionReconcileTimersRef.current;
      if (timers.has(interactionId)) return;
      const timer = setTimeout(() => {
        timers.delete(interactionId);
        const authoritativeSnapshot = lease.store.getState().snapshot;
        const stillPending = authoritativeSnapshot?.pendingInteractions.some(
          (interaction) => interaction.interactionId === interactionId,
        );
        if (!stillPending) return;
        // Root cause: the mobile Plan receipt ACK and the replayable cleanup are separate async paths; a lost cleanup frame
        // parks the stale interaction forever. Reuse the existing same-sub recovery only while the authoritative pending is still there past the grace period;
        // do not hide the popup locally and do not touch desktop continuous.
        logger.warn(
          "[v4-pane] pending unresolved after mobile Plan ACK; triggering authoritative recovery",
          {
            interactionId,
            sessionId,
            workspaceKey: workspaceIdentity?.trim() || workspacePath,
          },
        );
        lease.store.recoverFromStaleAuthority();
      }, MOBILE_PLAN_INTERACTION_RECONCILE_DELAY_MS);
      timers.set(interactionId, timer);
    },
    [compactForRemoteControl, lease, sessionId, workspaceIdentity, workspacePath],
  );
  const pluginReferenceIconsEnabled =
    isSessionPluginCatalogReady(state.status, sessionId, snapshot?.sessionId) &&
    rowsPartition !== null &&
    hasPluginReferenceRowsInPartition(rowsPartition);
  // The send_result settlement signal: the user message is actually painted into the history. z-code has no
  // optimistic rendering; the bubble appears only once the projection echoes a userInput row, so an accepted
  // ACK is not send completion.
  // useEffect, not a store subscription callback -- the effect runs after the DOM commit, when the bubble is on screen.
  useEffect(() => {
    const rows = snapshot?.rows.window;
    if (!rows || rows.length === 0) return;
    // Root cause: every streaming frame used to rescan the full history; with no send awaiting a render the
    // notification is a guaranteed no-op, so skip it.
    if (!conversationTelemetry?.hasPendingSendRenders()) return;
    // Do not just take the last userInput: a background result row may be appended right after it, and a
    // tail-only check misses the user's own row and misjudges it as render_timeout. The supervisor filters in
    // O(1) against the pending-render set, so backfill/session-reload rows never false-trigger.
    for (const row of rows) {
      if (row.kind === "userInput" && row.sourceCommandId) {
        conversationTelemetry.notifyUserInputRendered(row.sourceCommandId);
      }
    }
  }, [conversationTelemetry, snapshot]);
  const fileChangesRequestCache = useMemo(
    () => new Map<string, Promise<V4ConversationFileChangesResult>>(),
    [fileChanges, sessionId, snapshot?.logEpoch],
  );
  const [dismissedErrorKeys, setDismissedErrorKeys] = useState<readonly string[]>([]);
  const [sendSubmissionError, setSendSubmissionError] = useState<ZCodeUiError | null>(null);
  const [dropTargetController, handleDropTargetControllerChange] = useConversationDropTarget(
    onDropTargetControllerChange,
  );
  const readOnlyDropTargetController = useMemo<ConversationDropTargetController>(
    () => ({
      active: false,
      kind: null,
      onDragLeave: () => {},
      onDragOver: (event) => {
        if (!isConversationFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      },
      onDrop: (event) => {
        if (!isConversationFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
      },
    }),
    [],
  );
  const effectiveDropTargetController = readOnly
    ? readOnlyDropTargetController
    : dropTargetController;
  const isMobileTextInputViewport = useIsMobileTextInputViewport();

  // Stable callbacks read the latest values through refs, never depending on the fast-changing snapshot/text.
  const snapshotRef = useRef<ConversationSnapshot | null>(snapshot);
  const sessionIdRef = useRef(sessionId);
  const [highspeedOwner, setHighspeedOwner] = useState<{ key: string | null; generation: number }>({
    key: null,
    generation: 0,
  });
  useEffect(() => {
    let generation = 0;
    let disposed = false;
    const refresh = (changed = false) => {
      const current = ++generation;
      if (changed) resetHighspeedHealthyAttempts();
      void highspeedCardService
        .getCurrentOwnerKey()
        .then((key) => {
          if (!disposed && current === generation) setHighspeedOwner({ key, generation: current });
        })
        .catch(() => {
          if (!disposed && current === generation)
            setHighspeedOwner({ key: null, generation: current });
        });
    };
    const subscription = oauthService.onDidChangeSession(() => refresh(true));
    refresh();
    return () => {
      disposed = true;
      subscription.dispose();
    };
  }, [highspeedCardService, oauthService]);
  const [activeHighspeedCard, setActiveHighspeedCard] = useState<HighspeedCardSnapshot | null>(
    null,
  );
  const invalidateActiveHighspeedCard = useCallback(
    (cardId: string, failureKey: string) => {
      if (!claimHighspeedCardInvalidation(failureKey)) return;
      void highspeedCardService
        .invalidateCard(cardId)
        .then(() => {
          // Root cause: when a Highspeed failure leaves the card in the service, the Composer keeps
          // showing the boosted state and locks model selection. The service invalidates the single
          // source of truth by cardId, then clears that card's display projection; a stale failure
          // must not clear a newly drawn card.
          setActiveHighspeedCard((current) => (current?.cardId === cardId ? null : current));
        })
        .catch((error) => {
          releaseHighspeedCardInvalidation(failureKey);
          logger.warn("[highspeed] failed to invalidate highspeed card", {
            cardId,
            error: error instanceof Error ? error.message : String(error),
            sessionId,
          });
        });
    },
    [highspeedCardService, sessionId],
  );
  // One-shot activation-animation request: registered only by a fresh send-path draw hit, consumed once the composer locks the entrance style.
  const [highspeedActivationCardId, setHighspeedActivationCardId] = useState<string | null>(null);
  // Identity of the card this pane last presented: sends restoring/reusing the same card use it to rule out a fresh hit.
  const presentedHighspeedCardIdRef = useRef<string | null>(null);
  const highspeedMetricsInFlightRef = useRef(new Set<string>());
  const selectHighspeed = useShallow(getHighspeedSessionDependencies);
  const highspeedState = useSyncExternalStore(
    subscribeHighspeedTurns,
    () => selectHighspeed(sessionId),
    () => selectHighspeed(sessionId),
  );
  const [highspeedAutoShareClock, refreshHighspeedAutoShareClock] = useState(0);
  const dispatchCommandRef = useRef<
    | ((
        type: CommandType,
        payload: Record<string, unknown>,
        targetSessionId: string | null,
        baseRevision?: number,
        baseLogEpoch?: string,
      ) => Promise<CommandAck>)
    | null
  >(null);
  const autoOpenedAssistantPptxKeysRef = useRef<Set<string>>(new Set());
  const assistantPreviewPptxGateRef = useRef(createAssistantPreviewPptxAutoOpenGateState());
  const [assistantPreviewPptxAutoOpenTarget, setAssistantPreviewPptxAutoOpenTarget] =
    useState<AssistantPreviewPptxAutoOpenTarget | null>(null);
  const autoLoadIncompleteTurnCursorRef = useRef<string | null>(null);
  snapshotRef.current = snapshot;
  sessionIdRef.current = sessionId;
  const handleAutoOpenAssistantPptx = useCallback(
    (request: AssistantPreviewCardsAutoOpenRequest) => {
      if (!onAutoOpenAssistantPptx || request.sources.length === 0) return;
      if (autoOpenedAssistantPptxKeysRef.current.has(request.key)) return;
      autoOpenedAssistantPptxKeysRef.current.add(request.key);
      onAutoOpenAssistantPptx(request);
    },
    [onAutoOpenAssistantPptx],
  );
  const composerDraftStateRef = useRef({ hasContent: false, busy: false });
  // In composer edit mode this decides whether anything changed: read only when the edit target switches.
  const composerTextRef = useRef("");
  const composerEditWorkspaceModeRef = useRef<"preserve" | "rewind">("preserve");
  const [composerEditSubmitRequest, setComposerEditSubmitRequest] = useState(0);
  const timelineScrollToBottomRef = useRef<(() => void) | null>(null);
  const timelineScrollToQueryRef = useRef<
    ((target: { unitIndex: number; rowId: number }) => void) | null
  >(null);
  const conversationLayoutContainerRef = useRef<HTMLDivElement>(null);
  const workspaceKey = workspaceIdentity?.trim() || workspacePath;
  // Generation incremented on every Task/workspace rebind: A -> B -> A keeps the sessionId but bumps the generation.
  // Synced during render like sessionIdRef, so send callbacks across awaits read the latest binding.
  const paneBindingKey = `${workspaceKey}\u0000${sessionId ?? ""}`;
  const paneBindingRef = useRef({ key: paneBindingKey, generation: 0 });
  if (paneBindingRef.current.key !== paneBindingKey) {
    paneBindingRef.current = {
      key: paneBindingKey,
      generation: paneBindingRef.current.generation + 1,
    };
  }
  useEffect(() => {
    let disposed = false;
    if (!sessionId) {
      setActiveHighspeedCard(null);
      return () => undefined;
    }
    void highspeedCardService
      .getSnapshot()
      .then((serviceSnapshot) => {
        if (disposed) return;
        const card = serviceSnapshot.card;
        const now = Date.now();
        if (!card || card.taskId !== sessionId || card.expiresAt <= now) {
          setActiveHighspeedCard(null);
          return;
        }
        presentedHighspeedCardIdRef.current = card.cardId;
        setActiveHighspeedCard(card);
      })
      .catch((error) => {
        if (disposed) return;
        setActiveHighspeedCard(null);
        logger.warn(
          "[highspeed] failed to read card state; composer falls back to the normal state",
          {
            error: error instanceof Error ? error.message : String(error),
            sessionId,
          },
        );
      });
    return () => {
      disposed = true;
    };
  }, [highspeedCardService, sessionId]);
  useEffect(() => {
    if (!activeHighspeedCard) return;
    const cardId = activeHighspeedCard.cardId;
    const expiresAt = activeHighspeedCard.expiresAt;
    // Root cause: card clearing relied on a one-shot setTimeout; a hidden/sleeping window gets frozen by Chromium and the timer stalls,
    // while the composer countdown reads Date.now() every second and self-heals on wake -- leaving the zombie state where the countdown
    // hits 00:00:00 but the boosted composer never exits, curable only by the next prepareTurn.
    // On window re-entry, re-evaluate against the real clock: clear expired cards at once,
    // re-arm the remaining duration otherwise (same policy as the share-clock compensation below, spec 9.2/9.3).
    const clearIfExpired = () => {
      if (Date.now() < expiresAt) return false;
      setActiveHighspeedCard((current) => (current?.cardId === cardId ? null : current));
      return true;
    };
    if (clearIfExpired()) return;
    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      // Root cause: setTimeout counts monotonic time while expiry checks read wall-clock Date.now(); millisecond drift or an
      // NTP step-back fires the timer before wall-clock expiry. Without a re-arm, a foreground window's boosted state never exits.
      timer = window.setTimeout(() => {
        if (!clearIfExpired()) arm();
      }, expiresAt - Date.now());
    };
    arm();
    const refreshFromWindowWake = () => {
      if (document.visibilityState === "hidden") return;
      if (!clearIfExpired()) arm();
    };
    document.addEventListener("visibilitychange", refreshFromWindowWake);
    window.addEventListener("focus", refreshFromWindowWake);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshFromWindowWake);
      window.removeEventListener("focus", refreshFromWindowWake);
    };
  }, [activeHighspeedCard]);
  useEffect(() => {
    if (!sessionId) return;
    const nextAutoShareAt = resolveNextHighspeedAutoShareAt(sessionId);
    if (nextAutoShareAt === null) return;
    const delayMs = Math.max(0, nextAutoShareAt - Date.now()) + 20;
    // Root cause: the old logic used turn completion as the share clock and published after turn one; now the whole card's
    // expiresAt wakes the aggregation flow; if turns still run at expiry, wait for their completion events and trigger again.
    const timer = window.setTimeout(
      () => refreshHighspeedAutoShareClock((revision) => revision + 1),
      delayMs,
    );
    return () => window.clearTimeout(timer);
  }, [highspeedState, sessionId]);
  useEffect(() => {
    if (!sessionId) return;
    // Root cause (2026-08-31): expiry wakeups rely on renderer setTimeout; a hidden/occluded window gets frozen by Chromium,
    // timers stall, card-level TPS sampling and completion persistence halt, and the footer view button
    // stays disabled until the next message bumps the store version (violating spec 9.3: the expiry boundary
    // must re-render from the session clock, with no extra user message). On window re-entry run one clock tick at once;
    // every aggregation entry is claim/idempotence-guarded, so repeated triggers are side-effect free.
    const refreshFromWindowWake = () => {
      if (document.visibilityState === "hidden") return;
      refreshHighspeedAutoShareClock((revision) => revision + 1);
    };
    document.addEventListener("visibilitychange", refreshFromWindowWake);
    window.addEventListener("focus", refreshFromWindowWake);
    return () => {
      document.removeEventListener("visibilitychange", refreshFromWindowWake);
      window.removeEventListener("focus", refreshFromWindowWake);
    };
  }, [refreshHighspeedAutoShareClock, sessionId]);
  useEffect(() => {
    if (!sessionId || snapshot?.sessionId !== sessionId) return;
    const terminalStates = new Set(["completedSuccess", "completedInterrupted", "failed"]);
    const partition = getConversationRowsPartition(snapshot.rows.window);
    // Only rows carrying highspeed metadata and a sourceCommandId are adopted by hydration; the history-segment index caches by reference.
    hydrateHighspeedTurnsFromTranscript(
      sessionId,
      listHighspeedInputRows(partition).map((row) => ({
        sourceCommandId: row.sourceCommandId,
        createdAt: row.createdAt,
        highspeed: row.highspeed,
      })),
    );
    const pendingTurns = listPendingHighspeedTurns(sessionId);
    for (const record of pendingTurns) {
      const userRow = findUserInputBySourceCommandId(partition, record.sourceCommandId);
      if (userRow && !userRow.highspeed) {
        // Root cause: the Highspeed queue registers stats at admission ACK; if the card has expired by
        // promotion time, the CLI drops the Highspeed intent and uses the original model. Revoke the
        // pre-registration via the authoritative user row so regular output is not miscounted into the
        // Highspeed share.
        discardHighspeedTurn(record.sourceCommandId);
        continue;
      }
      const header = findTurnHeaderBySourceCommandId(partition, record.sourceCommandId);
      // Diagnostic (debug, high-frequency with snapshots): when completion stats never settle, the log names the missing piece.
      if (!header) {
        logger.debug("[highspeed] turn stats incomplete: turnHeader missing from rows.window", {
          sourceCommandId: record.sourceCommandId,
        });
        continue;
      }
      if (!terminalStates.has(header.state) || header.outputTokens === undefined) {
        logger.debug(
          "[highspeed] turn stats incomplete: turnHeader not final or outputTokens missing",
          {
            sourceCommandId: record.sourceCommandId,
            state: header.state,
            hasOutputTokens: header.outputTokens !== undefined,
          },
        );
        continue;
      }
      const durationMs = Math.max(
        0,
        header.activeMs ?? (header.endedAt !== undefined ? header.endedAt - header.startedAt : 0),
      );
      completeHighspeedTurn({
        sourceCommandId: record.sourceCommandId,
        outputTokens: header.outputTokens,
        durationMs,
        ...(header.modelDurationMs !== undefined
          ? { modelDurationMs: header.modelDurationMs }
          : {}),
        ...(header.toolDurationMs !== undefined ? { toolDurationMs: header.toolDurationMs } : {}),
        ...(header.otherDurationMs !== undefined
          ? { otherDurationMs: header.otherDurationMs }
          : {}),
      });
    }

    const autoShareNow = Date.now();
    for (const card of listExpiredHighspeedCardsAwaitingTps(sessionId, autoShareNow)) {
      if (card.ownerKey !== highspeedOwner.key) continue;
      const attempt = claimHighspeedHealthyAttempt(card.cardId, card.allTurnsCompleted);
      if (!attempt) {
        // Diagnostic (debug): once per card expiry plus one post-completion retry; if the chances run
        // out with no TPS, the share path is stuck.
        logger.debug("[highspeed] card-level healthy checks exhausted, still no valid TPS", {
          cardId: card.cardId,
          allTurnsCompleted: card.allTurnsCompleted,
        });
        continue;
      }
      void highspeedCardService
        .healthy(card.cardId, card.ownerKey)
        .then((usage) => {
          if (!usage) {
            releaseHighspeedHealthyAttempt(attempt);
            return;
          }
          if (usage.completionTokens <= 0 || usage.durationSeconds <= 0) {
            logger.warn(
              "[highspeed] card-level healthy returned no valid TPS; re-check after the turn completes",
              {
                cardId: card.cardId,
                completionTokens: usage.completionTokens,
                durationSeconds: usage.durationSeconds,
              },
            );
            return;
          }
          setHighspeedCardTps(card.cardId, usage.completionTokens / usage.durationSeconds);
        })
        .catch((error) => {
          logger.warn(
            "[highspeed] card-level healthy query failed; re-check after the turn completes",
            {
              cardId: card.cardId,
              error: error instanceof Error ? error.message : String(error),
            },
          );
        });
    }

    const dispatch = dispatchCommandRef.current;
    if (dispatch) {
      for (const record of listHighspeedTurnsAwaitingMetricsPersistence(sessionId)) {
        if (!record.metrics || highspeedMetricsInFlightRef.current.has(record.sourceCommandId)) {
          continue;
        }
        const userRow = findUserInputBySourceCommandId(partition, record.sourceCommandId);
        const regularTps = record.card.regularTps ?? userRow?.highspeed?.regularTps;
        const highspeedTps = getHighspeedCardTps(record.card.cardId);
        // Diagnostic (debug): a missing persistence precondition parks the turn in the queue forever; silent skips are undiagnosable.
        if (!userRow || !userRow.entityId || !regularTps || !highspeedTps) {
          logger.debug(
            "[highspeed] completion persistence precondition missing; deferring dispatch this turn",
            {
              sourceCommandId: record.sourceCommandId,
              userRowInWindow: userRow !== undefined && userRow !== null,
              hasEntityId: Boolean(userRow?.entityId),
              hasRegularTps: Boolean(regularTps),
              hasCardTps: Boolean(highspeedTps),
            },
          );
          continue;
        }
        const savedDurationMs = calculateHighspeedSavedDurationFromMetrics(
          record.metrics,
          regularTps,
          highspeedTps,
        );
        highspeedMetricsInFlightRef.current.add(record.sourceCommandId);
        let metricsPersisted = false;
        void dispatch(
          "setHighspeedMetrics",
          {
            target: { rowId: userRow.rowId, entityId: userRow.entityId },
            regularTps,
            outputTokens: record.metrics.outputTokens,
            durationMs: record.metrics.durationMs,
            highspeedTps,
            savedDurationMs,
            ...(record.metrics.modelDurationMs !== undefined
              ? { modelDurationMs: record.metrics.modelDurationMs }
              : {}),
            ...(record.metrics.toolDurationMs !== undefined
              ? { toolDurationMs: record.metrics.toolDurationMs }
              : {}),
            ...(record.metrics.otherDurationMs !== undefined
              ? { otherDurationMs: record.metrics.otherDurationMs }
              : {}),
          },
          sessionId,
          snapshot.revision,
          snapshot.logEpoch,
        )
          .then((ack) => {
            if (ack.status !== "accepted" && ack.status !== "duplicate") {
              logger.warn("[highspeed] completion stats persistence rejected", {
                reasonCode: ack.reasonCode,
                sourceCommandId: record.sourceCommandId,
                status: ack.status,
              });
              return;
            }
            markHighspeedTurnMetricsPersisted(record.sourceCommandId, savedDurationMs);
            metricsPersisted = true;
          })
          .catch((error) => {
            logger.warn("[highspeed] completion stats persistence failed", {
              error: error instanceof Error ? error.message : String(error),
              sourceCommandId: record.sourceCommandId,
            });
          })
          .finally(() => {
            highspeedMetricsInFlightRef.current.delete(record.sourceCommandId);
            // Root cause: the store update triggered by the persistence ACK can be consumed by React before in-flight cleanup,
            // skipping this turn's recompute; nudge once explicitly on ACK success so a next prompt is not required.
            if (metricsPersisted) {
              refreshHighspeedAutoShareClock((revision) => revision + 1);
            }
          });
      }
    }

    for (const candidate of listHighspeedCardAutoShareCandidates(sessionId)) {
      if (candidate.expiresAt > autoShareNow) continue;
      // Root cause: clearing only the in-flight state on failure lets later snapshots re-trigger the auto share until a 429.
      if (!claimHighspeedCardAutoShare(candidate.cardId, autoShareNow)) continue;
      // Share cards are now client-generated with no backend share call; on expiry the local stats publish to the bottom-left corner.
      browserGlobalNoticeStore?.publish(
        buildHighspeedShareNotice({ cardId: candidate.cardId, metrics: candidate.metrics }),
      );
      markHighspeedCardAutoShared(candidate.cardId);
    }

    // Diagnostic (debug, high-frequency with snapshots): when a card is expired, never attempted, and not candidate-listed,
    // log the blocking reason. On 2026-08-31 a bottom-left share card sat stale for 36 minutes with zero logs,
    // because every gate silently skipped.
    for (const cardId of listHighspeedCardsAwaitingAutoShare(sessionId, autoShareNow)) {
      const blockers = collectHighspeedCardShareBlockers(cardId);
      if (blockers.length > 0) {
        logger.debug("[highspeed] card expired but auto share never entered; blocking reason", {
          cardId,
          blockers,
        });
      }
    }
  }, [
    highspeedAutoShareClock,
    highspeedCardService,
    highspeedOwner,
    highspeedState,
    sessionId,
    snapshot,
  ]);
  const workspaceConfigOptions = useZCodeSessionStore(
    (store) => store.getWorkspaceState(workspacePath, workspaceIdentity).configOptions,
  );
  useEffect(() => {
    if (
      !sessionId ||
      snapshot?.sessionId !== sessionId ||
      !snapshot.config.provider.trim() ||
      !snapshot.config.model.trim() ||
      !workspaceConfigOptions?.length
    ) {
      return;
    }
    // Cause: V4 session config lives only in ConversationSnapshot, so the legacy task config bucket stays empty;
    // starting a task from a custom-model session, startDraft could only inherit the workspace default model.
    // Overlay the authoritative config onto the full catalog and cache per task; session/workspace sources of truth are untouched.
    useZCodeSessionStore
      .getState()
      .setTaskConfigOptions(
        workspacePath,
        sessionId,
        projectSessionConfigToTaskConfigOptions(workspaceConfigOptions, snapshot.config),
        workspaceIdentity,
      );
  }, [
    sessionId,
    snapshot?.config.mode,
    snapshot?.config.model,
    snapshot?.config.provider,
    snapshot?.config.thought,
    snapshot?.sessionId,
    workspaceConfigOptions,
    workspaceIdentity,
    workspacePath,
  ]);
  useEffect(() => {
    const scopeKey = `${workspaceKey}\u0000${sessionId ?? "draft"}`;
    const enabled = Boolean(onAutoOpenAssistantPptx && focused && sessionId);
    const result = advanceAssistantPreviewPptxAutoOpenGate(assistantPreviewPptxGateRef.current, {
      enabled,
      scopeKey,
      logEpoch: snapshot?.logEpoch,
      phase: snapshot?.control.phase,
      completedTurn: resolveLatestCompletedAssistantPreviewTurn(snapshot?.rows.window ?? []),
    });
    assistantPreviewPptxGateRef.current = result.state;
    if (result.target !== undefined) {
      setAssistantPreviewPptxAutoOpenTarget(result.target);
    }
  }, [
    focused,
    onAutoOpenAssistantPptx,
    sessionId,
    snapshot?.control.phase,
    snapshot?.logEpoch,
    snapshot?.rows.window,
    workspaceKey,
  ]);
  useEffect(() => {
    // Prevent stale keys after workspace/session/logEpoch switches; keys are isolated already, and the sweep is just a
    // lifecycle bound so long-lived workbench Sets do not grow with the session count.
    autoOpenedAssistantPptxKeysRef.current.clear();
  }, [sessionId, snapshot?.logEpoch, workspaceKey]);
  const composerTextInsertRequest = useZCodeSessionStore(
    (store) => store.getWorkspaceState(workspacePath, workspaceIdentity).composerTextInsertRequest,
  );
  const timelineBottomRequest = useZCodeSessionStore(
    (store) => store.getWorkspaceState(workspacePath, workspaceIdentity).timelineBottomRequest,
  );
  const draftRuntimeInvalidationVersion = useZCodeSessionStore(
    (store) =>
      store.getWorkspaceState(workspacePath, workspaceIdentity).draftRuntimeInvalidationVersion,
  );
  const handleExternalTextInsertApplied = useCallback(
    (requestId: number) => {
      useZCodeSessionStore
        .getState()
        .clearComposerTextInsertRequest(workspacePath, requestId, workspaceIdentity);
    },
    [workspaceIdentity, workspacePath],
  );
  // Command/send ordering belongs to the current session only; A's slow receipt must never block B.
  const configCommandBarrier = useMemo(
    () => createConfigCommandBarrier(),
    [workspaceKey, sessionId],
  );
  // Soft review is not a blocking interaction: never hide the Composer or disable selection quotes.
  const blockingInteractionId =
    snapshot?.pendingInteractions.find(
      (interaction) => interaction.payload.kind !== "workspaceHookReview",
    )?.interactionId ?? null;
  const panePresentation = useConversationPanePresentation();
  const isFloatingPresentation = panePresentation.presentation === "floating";
  const isRunning = Boolean(snapshot?.control.canStop);
  const { reportFloatingStatus } = panePresentation;
  const floatingOwnerKey = sessionId ?? "__draft__";
  // In floating form the timeline reports the last turn (same render unit's running state, duration, and final answer);
  // the report carries its owner so a previous session's summary never leaks into the new one after a switch.
  const [floatingLatestTurn, setFloatingLatestTurn] = useState<{
    ownerKey: string;
    summary: ConversationLatestTurnSummary;
  } | null>(null);
  const handleFloatingLatestTurnSummaryChange = useCallback(
    (summary: ConversationLatestTurnSummary) =>
      setFloatingLatestTurn({ ownerKey: floatingOwnerKey, summary }),
    [floatingOwnerKey],
  );
  const floatingLatestTurnSummary =
    isFloatingPresentation && floatingLatestTurn?.ownerKey === floatingOwnerKey
      ? floatingLatestTurn.summary
      : null;
  const floatingTurnKey = floatingLatestTurnSummary?.turnKey ?? null;
  const floatingTurnRunning = floatingLatestTurnSummary?.running ?? false;
  const floatingTurnAnswer = floatingLatestTurnSummary?.answer ?? null;
  const hasFloatingLatestTurn = floatingLatestTurnSummary !== null;
  useEffect(() => {
    // The floating full-view window shows only the focused pane's status; docked, reportFloatingStatus is a noop.
    if (!focused) return;
    reportFloatingStatus({
      running: isRunning,
      blockingInteractionId,
      ownerKey: floatingOwnerKey,
      latestTurn: hasFloatingLatestTurn
        ? { turnKey: floatingTurnKey, running: floatingTurnRunning, answer: floatingTurnAnswer }
        : null,
    });
  }, [
    blockingInteractionId,
    floatingOwnerKey,
    floatingTurnAnswer,
    floatingTurnKey,
    floatingTurnRunning,
    focused,
    hasFloatingLatestTurn,
    isRunning,
    reportFloatingStatus,
  ]);
  const selectionSideChatKey = sessionId
    ? buildSelectionSideChatKey(workspaceKey, sessionId)
    : null;
  const selectionSideActionBlocked = useSyncExternalStore(
    subscribeSelectionSideChatRuntime,
    () =>
      activeSelectionSideChatSessionId
        ? isSelectionSideChatBlocked(activeSelectionSideChatSessionId)
        : false,
    () => false,
  );
  const timelineScrollMemoryKey = buildChatSessionScrollMemoryKey({
    workspacePath,
    workspaceIdentity,
    paneId,
    sessionId,
    taskId: null,
  });

  const {
    agentStartupAllowed: providerAgentStartupAllowed,
    error: draftModelReadinessError,
    dismissError: dismissDraftModelReadinessError,
    ensureReadyForSend: ensureDraftModelReadyForSend,
    markProviderNotReady: markDraftProviderNotReady,
  } = useDraftModelReadinessGate({
    workspacePath,
    workspaceIdentity,
    provider,
    sessionId,
    modelSelectionService,
  });

  // A cold restore may reach the remote before project ownership recovers; the prewarm would then
  // create without a projectId and fail in a loop. Gate creation on the draft owner's ownership; it
  // resolves naturally once a project is picked. Live sessions and unfiled local drafts are unrestricted.
  const draftProjectReady =
    sessionId !== null ||
    !isRemoteWorkspaceIdentity(workspaceIdentity ?? "") ||
    Boolean(composerProjectId);
  const draftAgentStartupAllowed =
    providerAgentStartupAllowed && remoteAvailable && draftProjectReady;

  // Composer edit state: the draft switches to the edit scope (docs/ui/composer-edit-mode.md); the
  // original draft stays in its own scope.
  const composerEditScopeId = useComposerEditStore((store) =>
    sessionId
      ? store.sessions[composerEditSessionKey(workspaceKey, sessionId)]?.scopeId
      : undefined,
  );
  // The Composer holds the renderer intent for the next Submission; the prewarm session only carries draft prewarming.
  const {
    composerDraft,
    composerDraftScopeToken,
    modelSelectionRead,
    draftConfig,
    draftConfigRef,
    resolveInitialDraftConfig,
    handleDraftSelectModel,
    handleDraftSelectThought,
    handleDraftSwitchMode,
    observeDraftPermissionGrant,
    promoteComposerDraft,
    captureAcceptedModelSelection,
    replaceComposerDraft,
    stageComposerContent,
    captureComposerContentLifecycleCommit,
    captureComposerSubmissionDraftTransaction,
    updateComposerContent,
    persistComposerContent,
    keepEditConfigOnExit,
    modelMigrationNotice,
    markModelMigrationNoticeShown,
    dismissModelMigrationNotice,
  } = useDraftConfigControl({
    workspacePath,
    workspaceIdentity,
    provider,
    sessionId,
    sessionConfig: runtimeReady && snapshot?.sessionId === sessionId ? snapshot.config : null,
    agentStartupAllowed: draftAgentStartupAllowed,
    modelSelectionService,
    editScopeId: composerEditScopeId ?? null,
  });
  // Toast after the server-side rule migrates the draft model: copy comes from the server only, localized by this device's UI language;
  // with no copy available, no toast and no shown-once mark. The copy renders verbatim, without placeholder formatting.
  // Before the language setting loads, locale is a placeholder; never toast nor mark shown-once based on it.
  const modelGuideMessage =
    modelMigrationNotice && localeResolved
      ? resolveDraftModelMigrationNoticeText(modelMigrationNotice, locale)
      : null;
  const modelGuide = useMemo(
    () =>
      modelGuideMessage
        ? {
            message: modelGuideMessage,
            dismissLabel: intl.formatMessage({ id: "common.close" }),
            onShown: markModelMigrationNoticeShown,
            onDismiss: dismissModelMigrationNotice,
          }
        : null,
    [dismissModelMigrationNotice, intl, markModelMigrationNoticeShown, modelGuideMessage],
  );
  useEffect(() => {
    if (
      !sessionId ||
      snapshot?.sessionId !== sessionId ||
      snapshot.control.phase !== "error" ||
      !snapshot.control.lastError ||
      activeHighspeedCard?.taskId !== sessionId
    ) {
      return;
    }
    const lastError = snapshot.control.lastError;
    const attribution = lastError.attribution;
    if (attribution?.highspeedCardId !== undefined) {
      // The new Agent states per-turn Highspeed usage as string/null and publishes highspeedFallbackUnavailable when a creation- or request-phase failure declares a fallback
      // but no fallback target can be created (spec 2.2, fail means drop the card).
      // Root cause: only the provider_not_found/model_not_found catalog codes were honored. On a request-phase 3402 or network failure with nowhere to fall back
      // there was no fallback event; TurnError's code is the provider code "3402", missing from the allowlist,
      // so the card kept locking the model picker and the next turn reused a dead card. Card drops now trust only the structured fact Core publishes, never error-code
      // inference: non-fallback errors such as over-window or local runtime failures omit the field and can never invalidate a card by mistake.
      if (
        attribution.highspeedCardId !== activeHighspeedCard.cardId ||
        attribution.highspeedFallbackUnavailable !== true
      ) {
        return;
      }
    } else if (
      !["provider_not_found", "model_not_found"].includes(lastError.code) ||
      lastError.at < activeHighspeedCard.issuedAt
    ) {
      // Legacy Agents (no highspeedCardId field): only catalog model errors count as the recovery boundary, so tool or local-runtime
      // failures never invalidate the card by accident. The error terminal state stays in the projection until the next turn starts, and because the draw happens before the send, that lower time bound keeps the previous turn's
      // catalog error from clearing the freshly drawn card (the claim key carries the new cardId; dedupe alone cannot guarantee it).
      return;
    }
    // Invalidation still goes through the service owner by cardId, keeping the nextDrawAt cooldown.
    invalidateActiveHighspeedCard(
      activeHighspeedCard.cardId,
      `turn-error:${sessionId}:${lastError.at}:${activeHighspeedCard.cardId}`,
    );
  }, [activeHighspeedCard, invalidateActiveHighspeedCard, sessionId, snapshot]);

  useEffect(() => {
    if (!sessionId || snapshot?.sessionId !== sessionId) return;
    const now = Date.now();
    // Only userInput rows with highspeed metadata and a sourceCommandId can carry fallbackAt; history segments cache by reference.
    for (const row of listHighspeedInputRows(getConversationRowsPartition(snapshot.rows.window))) {
      if (row.highspeed.fallbackAt === undefined) continue;
      const sourceCommandId = row.sourceCommandId;
      if (
        !compactForRemoteControl &&
        activeHighspeedCard?.taskId === sessionId &&
        activeHighspeedCard.cardId === row.highspeed.cardId
      ) {
        // Root cause: historical fallback rows used to invalidate the current card unconditionally -- a stale card's event cleared a new one, and mobile even invoked
        // write RPCs it had no right to. Entitlement writes accept only the service's current card's exact identity; the toast still reports the historical fact independently.
        invalidateActiveHighspeedCard(
          row.highspeed.cardId,
          `fallback:${sourceCommandId}:${row.highspeed.cardId}`,
        );
      }
      if (
        focused &&
        now - row.highspeed.fallbackAt >= -5_000 &&
        now - row.highspeed.fallbackAt <= 15_000 &&
        claimHighspeedFallbackToast(sourceCommandId)
      ) {
        // Card expiry and unavailable-boost get distinct copy; legacy data lacks fallbackReason, so treat it as expiry.
        toast(
          intl.formatMessage({
            id:
              row.highspeed.fallbackReason === "highspeed_card_expired" ||
              row.highspeed.fallbackReason === undefined
                ? "chat.highspeed.cardExpiredFallback"
                : "chat.highspeed.requestFailedFallback",
          }),
        );
      }
    }
  }, [
    activeHighspeedCard,
    compactForRemoteControl,
    focused,
    intl,
    invalidateActiveHighspeedCard,
    sessionId,
    snapshot,
  ]);
  const modelSelectionView =
    modelSelectionRead.state.status === "ready" ? modelSelectionRead.state.view : null;
  // A selection re-read does not mean the provider catalog went stale. Historical names reuse the same-host directory kept by the hook,
  // avoiding the fallback to raw ids and the jump back to names; submitted config still uses only the ready full View.
  const modelSelectionDisplayView =
    modelSelectionView ??
    (modelSelectionRead.state.status === "loading" ? modelSelectionRead.state.catalog : null);
  const draftModelSelectionRevisionRef = useRef<number | null>(null);
  useEffect(() => {
    if (sessionId !== null) {
      draftModelSelectionRevisionRef.current = null;
      return;
    }
    const revision = modelSelectionView?.revision ?? null;
    const previousRevision = draftModelSelectionRevisionRef.current;
    draftModelSelectionRevisionRef.current = revision;
    if (
      revision === null ||
      previousRevision === null ||
      revision === previousRevision ||
      (draftConfigRef.current.provider && draftConfigRef.current.model)
    ) {
      return;
    }
    // Cause: on cold start a regular provider prewarms the draft before the Account Overlay reaches
    // Selection View. The prewarm session froze an early fallback, so even with the latest View including the account connection,
    // the renderer stayed on the old model forever. An unsent draft without an explicit choice is not an execution fact; on View updates,
    // recycle and rebuild from the latest choice, while explicit selections and live sessions stay frozen.
    useZCodeSessionStore.getState().invalidateDraftRuntime(workspacePath, workspaceIdentity);
  }, [draftConfigRef, modelSelectionView?.revision, sessionId, workspaceIdentity, workspacePath]);
  const recommendStartPlan = useStartPlanRecommendation(modelSelectionView);
  const createSubmissionFromComposer = useMemo(
    () => createSubmissionConfigReader(draftConfigRef, modelSelectionView),
    [draftConfigRef, modelSelectionView],
  );
  const composerSubmissionReady = useMemo(
    () => createComposerSubmissionConfig(draftConfig, modelSelectionView) !== null,
    [draftConfig, modelSelectionView],
  );
  // When the session's resident model left the Registry (plan expired / account switched), the View carries only selectionIssue and draftConfig has no model,
  // so the send gate silently disables sending. The same selectionIssue is derived into a dismissable banner telling the user to pick a model again.
  const [dismissedModelUnavailableKey, setDismissedModelUnavailableKey] = useState<string | null>(
    null,
  );
  const sessionModelUnavailable = useMemo(
    () =>
      resolveSessionModelUnavailable({
        sessionId,
        // composerDraft.modelSelection is the session's original choice and the resolution input of modelSelectionRead;
        // draftConfig.modelSelection is the resolution result, already empty once invalid, so it cannot identify which choice went stale.
        modelSelection: composerDraft.modelSelection,
        modelSelectionState: modelSelectionRead.state,
      }),
    [composerDraft.modelSelection, modelSelectionRead.state, sessionId],
  );
  const codingPlanUpgradeDialog = useOptionalCodingPlanUpgradeDialog();
  const openSettingsTab = useOptionalTabStore((state) => state.openSettingsTab);
  const billingDiscount = useCodingPlanBillingDiscountFromService(
    baseWorkspaceServices.codingPlanSubscriptionService,
  );
  const projectDirectory = useOptionalProjectDirectoryActions();
  const commitCreatedTask = projectDirectory?.commitCreatedTask;
  const refreshTaskGroups = projectDirectory?.refreshTaskGroups;
  const draftNavigation = useMemo(
    () => ({ controller: new AbortController() }),
    [workspaceKey, sessionId],
  );
  useEffect(() => {
    // StrictMode replays effects; each scope's requests keep their own cancellation signal.
    draftNavigation.controller = new AbortController();
    return () => draftNavigation.controller.abort();
  }, [draftNavigation]);
  // The first-send commandId already exists at accepted time and is also the completion message_id; no need to wait for the reply.
  const reportDraftCreated = useCallback(
    (createdSessionId: string, source: SessionCreateSource, messageId: string) => {
      void reportSessionCreate(platform, {
        sessionId: createdSessionId,
        messageId,
        workspacePath,
        workspaceIdentity,
        remoteSessionId,
        source,
        clientKind: isDesktop ? "desktop" : compactForRemoteControl ? "mobile" : "web",
      });
    },
    [
      platform,
      workspacePath,
      workspaceIdentity,
      remoteSessionId,
      isDesktop,
      compactForRemoteControl,
    ],
  );
  const handleDraftSessionCreated = useCallback(
    async (
      createdSessionId: string,
      createSource?: SessionCreateSource,
      messageId?: string,
      taskGroupId?: string | null,
    ) => {
      if (messageId) reportDraftCreated(createdSessionId, createSource ?? "session", messageId);
      const commit = () => {
        // A late first-send acceptance must not steal back a page the user already left; navigation and the draft handoff share the owner's generation check.
        if (!promoteComposerDraft(createdSessionId)) return;
        // Root cause: the session-open metric measures existing sessions, yet a draft first-send used to hand the freshly created/prewarm-promoted
        // sessionId straight to the same hook. The prewarm lease kept the draft-era startedAt and empty-snapshot timing,
        // inflating idle hours into total/react. The creation boundary marks this pane's first binding; after leaving,
        // explicitly reopening the same session clears the mark and restores normal existing-session open metrics.
        newlyCreatedSessionIdRef.current = createdSessionId;
        onSessionCreated?.(createdSessionId, "draft-promotion");
      };
      const organize =
        taskGroupId !== undefined
          ? async () => {
              const task = {
                taskId: createdSessionId,
                workspacePath,
                ...(workspaceIdentity ? { workspaceIdentity } : {}),
                hostId: remoteHostIdFromWorkspaceIdentity(workspaceIdentity ?? "") ?? "local",
              };
              const attempt = async () => {
                try {
                  if (!baseWorkspaceServices.taskGroupService)
                    throw new Error("task-group.service-unavailable");
                  await baseWorkspaceServices.taskGroupService.admit({
                    tasks: [task],
                    placement: {
                      task,
                      groupId: taskGroupId,
                      creationId: messageId ?? createdSessionId,
                    },
                  });
                  // Grouping is an independent projection; re-read lag must not extend the completion of an accepted first send or the organize write.
                  void refreshTaskGroups?.();
                } catch (cause) {
                  // The session exists; an organize failure must not throw into the send layer, or the user is tempted to send again.
                  // The retry closure holds only this creation's address and placement and never calls createSession.
                  logger.error("[task-groups] new-task ownership commit failed", cause);
                  toast(intl.formatMessage({ id: "taskGroup.failed" }), {
                    durationMs: 0,
                    actionLabel: intl.formatMessage({ id: "taskGroup.retryPlacement" }),
                    onAction: () => void attempt(),
                    dedupeKey: `task-group:${createdSessionId}`,
                  });
                }
              };
              await attempt();
            }
          : undefined;
      if (commitCreatedTask) {
        await commitCreatedTask(
          { taskId: createdSessionId, workspacePath, workspaceIdentity },
          commit,
          draftNavigation.controller.signal,
          organize,
        );
      } else {
        void organize?.();
        commit();
      }
    },
    [
      commitCreatedTask,
      baseWorkspaceServices.taskGroupService,
      refreshTaskGroups,
      intl,
      draftNavigation,
      reportDraftCreated,
      onSessionCreated,
      promoteComposerDraft,
      workspaceIdentity,
      workspacePath,
    ],
  );
  const { settings: sharedSettings } = useSettings();
  const readPlanIdentitySnapshot = usePlanIdentitySnapshot(
    sharedSettings?.providerFamilyDomain,
    sharedSettings?.providerFamilyDomain
      ? sharedSettings.providerFamilyConnectionSelections?.[sharedSettings.providerFamilyDomain]
      : undefined,
    baseWorkspaceServices.usageStatsService,
  );
  const appFollowupMode = resolveAppFollowupMode(sharedSettings);
  const messageStreamShowReasoning = sharedSettings?.messageStreamShowReasoning ?? true;
  const messageStreamShowTodos = sharedSettings?.messageStreamShowTodos ?? false;
  const snapshotSessionId = snapshot?.sessionId ?? null;
  const snapshotFollowupMode = snapshot?.config.followupMode ?? null;
  const snapshotRevision = snapshot?.revision ?? null;

  // Injection mirrors PermissionDialog: theme/codePreviewSettings resolve from the store in the host,
  // and reach the memoized row components (MessageResponse/ToolCallBlocks) through the stable rowContext reference.
  const theme = useZCodeStoreWithDefault((state) => state.theme, "system");
  const codePreviewSettings = useZCodeStoreWithDefault(
    (state) => state.codePreviewSettings,
    DEFAULT_CODE_PREVIEW_SETTINGS,
  );
  // Tier 1 fork jump: clicking a child session's forkNotice switches this pane in place to the parent, reusing the fork
  // landing onSessionCreated (primary -> setActiveTaskId, split -> bindPaneSession). rowId is reserved for
  // Tier 2 precise scrolling -- forkNotice.parentRowId is a constant-0 placeholder, ignored here.
  const handleNavigateToRow = useCallback(
    (targetSessionId: string, _rowId: number) => {
      if (!targetSessionId || targetSessionId === sessionId) {
        return;
      }
      onSessionCreated?.(targetSessionId);
    },
    [onSessionCreated, sessionId],
  );
  const resolveRecentScope = useCallback(
    async (targetSessionId: string) => {
      if (!sessionId) return newTaskComposerScope;
      const projectService = baseWorkspaceServices.projectService;
      if (!projectService) throw new Error("project.service-unavailable");
      // Assistant sessions live outside the primary task index; plain sessions and forks always use their own ownership.
      const taskId =
        selectionSideChat && targetSessionId === sessionId && rootSessionId
          ? rootSessionId
          : targetSessionId;
      const { projectId } = await projectService.resolveSessionDirectories(
        { workspacePath, workspaceIdentity, taskId },
        newTaskComposerScope.hostId,
      );
      return { ...newTaskComposerScope, projectId };
    },
    [
      sessionId,
      newTaskComposerScope,
      baseWorkspaceServices.projectService,
      selectionSideChat,
      rootSessionId,
      workspacePath,
      workspaceIdentity,
    ],
  );

  const dispatchCommand = useCallback(
    async (
      type: CommandType,
      payload: Record<string, unknown>,
      targetSessionId: string | null,
      baseRevision?: number,
      baseLogEpoch?: string,
      telemetrySeed?: ConversationPromptTelemetrySeed,
      highspeedCard?: HighspeedCardSnapshot,
      onEnvelopeCreated?: (envelope: CommandEnvelope) => void,
      creationProjectId?: string | null,
      sessionCreateSource?: SessionCreateSource,
      recentSubmissionOverride?: ComposerSubmissionConfig | null,
      creationTaskGroupId?: string | null,
      submittedDraftText?: string,
    ): Promise<CommandAck> => {
      // Offline clicks/shortcuts must not enter the accepted-command recovery ledger, let alone auto-send after reconnect.
      if (!remoteAvailable) throw createRemoteWorkspaceDisconnectedError();
      const submission = submissionConfigFromCommand(type, payload);
      // A boosted turn's payload modelSelection gets overwritten by the execution materials to the hidden
      // boost provider; Recent records the user's original Composer choice (the new-task draft's model
      // seed). The boosted turn must receive the submission frozen by the caller before sending (spec 5.1).
      // Accepted-side writes have a separate boost-identity fallback guard.
      const recentSubmission = recentSubmissionOverride ?? submission;
      // Ownership is fixed at send time; one cwd can belong to several projects, and tab switches or late ACKs must not rewrite the target.
      let recentScope =
        creationProjectId === undefined
          ? newTaskComposerScope
          : { ...newTaskComposerScope, projectId: creationProjectId };
      // Freeze the selection and issue order before the async ownership query so a slow query cannot rank an earlier command as newest.
      const recentReceipt = recentSubmission
        ? prepareComposerRecentReceipt(recentScope, recentSubmission)
        : undefined;
      if (recentSubmission && sessionId && targetSessionId) {
        recentScope = await resolveRecentScope(targetSessionId);
      }
      if (recentReceipt) recentReceipt.scope = recentScope;
      const pendingDraft =
        sessionId === null && recentScope.projectId === null
          ? readPendingTaskDraft(recentScope)
          : null;
      const acceptSelection =
        submission && (sessionId === null || targetSessionId === sessionId)
          ? captureAcceptedModelSelection(submission.modelSelection)
          : undefined;
      const envelope = createCommandEnvelope({
        type,
        sessionId: targetSessionId,
        payload: payload as never,
        ...(baseRevision !== undefined ? { baseRevision } : {}),
        ...(baseLogEpoch ? { baseLogEpoch } : {}),
      });
      onEnvelopeCreated?.(envelope);
      const projectId =
        type === "createSession"
          ? creationProjectId !== undefined
            ? creationProjectId
            : useZCodeSessionStore.getState().getWorkspaceState(workspacePath, workspaceIdentity)
                .draftProjectId
          : undefined;
      // Must run before the first upstream write: a queryable clue survives transport errors/renderer refreshes.
      pendingCommandRegistry.record(
        envelope,
        type === "createSession"
          ? {
              workspace: {
                workspacePath,
                ...(workspaceIdentity ? { workspaceIdentity } : {}),
              },
              ...(projectId !== undefined ? { projectId } : {}),
              ...(recentReceipt
                ? {
                    composer: {
                      ...recentReceipt,
                      submittedText: submittedDraftText,
                      ...(pendingDraft?.workspacePath === workspacePath
                        ? { draftId: pendingDraft.draftId }
                        : {}),
                    },
                  }
                : {}),
              taskGroupId:
                creationTaskGroupId !== undefined
                  ? creationTaskGroupId
                  : useZCodeSessionStore
                      .getState()
                      .getWorkspaceState(workspacePath, workspaceIdentity).draftTaskGroupId,
              sessionCreateSource:
                sessionCreateSource ??
                useZCodeSessionStore.getState().getWorkspaceState(workspacePath, workspaceIdentity)
                  .draftCreateSource,
            }
          : recentReceipt
            ? {
                workspace: { workspacePath, ...(workspaceIdentity ? { workspaceIdentity } : {}) },
                ...(sessionId === null
                  ? {
                      projectId: recentScope.projectId,
                      taskGroupId:
                        creationTaskGroupId ??
                        useZCodeSessionStore
                          .getState()
                          .getWorkspaceState(workspacePath, workspaceIdentity).draftTaskGroupId,
                      sessionCreateSource:
                        sessionCreateSource ??
                        useZCodeSessionStore
                          .getState()
                          .getWorkspaceState(workspacePath, workspaceIdentity).draftCreateSource,
                    }
                  : {}),
                composer: {
                  ...recentReceipt,
                  submittedText: submittedDraftText,
                  ...(pendingDraft?.workspacePath === workspacePath
                    ? { draftId: pendingDraft.draftId }
                    : {}),
                },
              }
            : undefined,
      );
      // While the first send waits for the prewarm, the closure's pane lease may still be empty; resolve the same projection owner by command target,
      // so pending-projection input is not missed (placeholder flash-back) and command state never lands in another session after a switch.
      const commandLease =
        targetSessionId && type !== "createSession" ? layer.acquire(targetSessionId) : null;
      try {
        if (commandLease) {
          commandLease.store.markCommandPending({
            commandId: envelope.commandId,
            type: envelope.type,
            issuedAt: envelope.issuedAt,
          });
        }
        let ack: CommandAck;
        try {
          if (telemetrySeed?.localTtft && !workspaceIdentity?.trim()) {
            envelope.ttft = getLocalTtftObserver()?.dispatch(
              telemetrySeed.localTtft,
              workspacePath,
              envelope.commandId,
              targetSessionId,
            );
          }
          ack =
            projectId !== undefined
              ? await sendCommand(envelope, { projectId })
              : await sendCommand(envelope);
          if (telemetrySeed?.localTtft && ack.reasonCode === "guard.heldQueueConfirmationStale")
            getLocalTtftObserver()?.confirmationRetry(telemetrySeed.localTtft);
          else if (telemetrySeed?.localTtft)
            getLocalTtftObserver()?.ack(telemetrySeed.localTtft, ack.status, ack.ttftExcluded);
        } catch (error) {
          if (telemetrySeed?.localTtft)
            getLocalTtftObserver()?.exclude(telemetrySeed.localTtft, "failed");
          if (commandLease) {
            commandLease.store.settleCommand(envelope.commandId);
          }
          if (isProviderNotReadyError(error)) {
            // provider_not_ready rejects deterministically before Host getClient, so the CLI cannot have been
            // admitted yet. unknown queries keep only the pending state, so the rejected record must be cleared right here.
            pendingCommandRegistry.rejectCommand(envelope.sessionId, envelope.commandId);
          }
          recordV4CommandAck({
            type,
            status: "transport-error",
            reasonCode: String(error),
            at: Date.now(),
          });
          // Send-funnel settlement: only real user sends carry telemetrySeed; two-step createSession and
          // background tasks have none, so they can never fake a send_result.
          if (telemetrySeed) {
            conversationTelemetry?.settleSendResult({
              seed: telemetrySeed,
              sessionId: targetSessionId,
              commandId: envelope.commandId,
              status: "fail",
              reasonCode: isProviderNotReadyError(error) ? "provider_not_ready" : "transport_error",
            });
          }
          throw error;
        }
        pendingCommandRegistry.applyAck(envelope, ack);
        const editBlocked =
          ack.result?.type === "editUserQuery" && ack.result.disposition === "blocked";
        if (ack.status === "accepted") {
          acceptSelection?.();
        }
        if (
          commandLease &&
          !editBlocked &&
          requiresAcceptedInputProjection(type) &&
          (ack.status === "accepted" || ack.status === "duplicate")
        ) {
          // Root cause: editUserQuery publishes the branch cut first; if the replacement user row's topic projection
          // stays silent the UI shows only the truncated result. After the ACK it must await the authoritative input projection like sendText;
          // the watchdog only re-subscribes -- it never fabricates messages, restores old branches, or replays commands.
          commandLease.store.expectAcceptedInputProjection(envelope.commandId);
        }
        // A file-conflict edit issues no new turn: no seed, or the funnel would report a send_btn with no completion.
        if (ack.status === "accepted" && telemetrySeed && !editBlocked) {
          const acceptedSessionId =
            ack.result?.type === "createSelectionSideSession"
              ? ack.result.sessionId
              : (targetSessionId ??
                (ack.result?.type === "createSession" ? ack.result.sessionId : null));
          if (acceptedSessionId) {
            conversationTelemetry?.acceptPromptSeed({
              ...telemetrySeed,
              sessionId: acceptedSessionId,
              sourceCommandId: envelope.commandId,
              memoryEnabled: ack.memoryEnabled,
            });
          }
        }
        if (ack.status === "accepted" && highspeedCard && targetSessionId) {
          recordHighspeedTurn({
            sessionId: targetSessionId,
            sourceCommandId: envelope.commandId,
            card: highspeedCard,
            createdAt: Date.now(),
          });
        }
        if (telemetrySeed) {
          // The queued double-confirm ACK returns null (non-terminal); settling there would let first-wins swallow the real result.
          const outcome = resolveSendAckSettlement(ack);
          if (outcome) {
            const settledSessionId =
              ack.result?.type === "createSelectionSideSession"
                ? ack.result.sessionId
                : (targetSessionId ??
                  (ack.result?.type === "createSession" ? ack.result.sessionId : null));
            if (outcome.kind === "awaitRender") {
              // The ACK only proves the Host accepted the command; the user bubble is not painted yet --
              // end-to-end latency settles once the projection echoes a userInput row (or on the 30s timeout).
              conversationTelemetry?.awaitSendRender({
                seed: telemetrySeed,
                sessionId: settledSessionId,
                commandId: envelope.commandId,
                ackStatus: outcome.ackStatus,
              });
            } else {
              conversationTelemetry?.settleSendResult({
                seed: telemetrySeed,
                sessionId: settledSessionId,
                commandId: envelope.commandId,
                status: outcome.status,
                ackStatus: outcome.ackStatus,
                reasonCode: outcome.reasonCode,
              });
            }
          }
        }
        // Production renderer logs are off; the ack summary goes to a bounded debug buffer for e2e/field probes.
        recordV4CommandAck({
          type,
          status: ack.status,
          ...(ack.reasonCode ? { reasonCode: ack.reasonCode } : {}),
          revisionAtDecision: ack.revisionAtDecision,
          at: Date.now(),
        });
        if (shouldResyncForStaleAuthority(ack)) {
          // When epoch/entity authority changed, clearing only the optimistic overlay keeps sending commands at the old
          // target; only the unified same-subscription recovery allows a fresh verdict based on same-generation rowId/entityId.
          commandLease?.store?.recoverFromStaleAuthority();
        }
        // Without settle on rejected/stale/failed the optimistic overlay lingers forever.
        if (
          commandLease &&
          (editBlocked || (ack.status !== "accepted" && ack.status !== "duplicate"))
        ) {
          commandLease.store.settleCommand(envelope.commandId);
        }
        if (commandLease && type === "editUserQuery") {
          // While the ACK lands before the replacement, keep the inline editor open so its early collapse cannot cause an extra height jump.
          await commandLease.store.waitForEditPresentation(envelope.commandId);
        }
        return ack;
      } finally {
        commandLease?.release();
      }
    },
    [
      captureAcceptedModelSelection,
      newTaskComposerScope,
      resolveRecentScope,
      conversationTelemetry,
      layer,
      provider,
      sendCommand,
      remoteAvailable,
      sessionId,
      workspaceIdentity,
      workspacePath,
    ],
  );
  dispatchCommandRef.current = dispatchCommand;

  const handleFetchFileChanges = useCallback(
    (target: ConversationRowTarget, options: ConversationFileChangesRequestOptions) => {
      const current = snapshotRef.current;
      if (!sessionId || !current) {
        return Promise.resolve({
          files: 0,
          additions: 0,
          deletions: 0,
          items: [],
        });
      }
      const cacheKey = JSON.stringify([
        options.cachePolicy,
        sessionId,
        current.logEpoch,
        // rewind flips active to reverted under the same logEpoch/row/entity; the terminal
        // cache must carry that semantic version and not reuse the pre-undo full diff.
        options.cachePolicy === "in-flight"
          ? current.revision
          : (options.fileChangesState ?? "unknown"),
        target.rowId,
        target.entityId,
      ]);
      const cachedRequest = fileChangesRequestCache.get(cacheKey);
      if (cachedRequest) {
        fileChangesRequestCache.delete(cacheKey);
        fileChangesRequestCache.set(cacheKey, cachedRequest);
        return cachedRequest;
      }

      // Unmounted virtual rows lose local state, so a remounted preview card re-fetches fileChanges containing the full
      // patch; the cache must live in SessionPane to share one request with the file-changes panel.
      let request: Promise<V4ConversationFileChangesResult>;
      request = fileChanges({
        sessionId,
        target,
        baseRevision: current.revision,
        baseLogEpoch: current.logEpoch,
      }).then(
        (result) => {
          // A success during a run may still be a partial diff of the current revision; share only the
          // in-flight Promise and drop it once settled, so the final card never reuses an early result.
          if (
            options.cachePolicy === "in-flight" &&
            fileChangesRequestCache.get(cacheKey) === request
          ) {
            fileChangesRequestCache.delete(cacheKey);
          }
          return result;
        },
        (error: unknown) => {
          // A failure must not poison later retries; delete only the current Promise so an old request cannot remove a newer same-key one.
          if (fileChangesRequestCache.get(cacheKey) === request) {
            fileChangesRequestCache.delete(cacheKey);
          }
          if (shouldResyncForStaleAuthority(error)) {
            lease?.store?.recoverFromStaleAuthority();
          }
          throw error;
        },
      );
      fileChangesRequestCache.set(cacheKey, request);
      while (fileChangesRequestCache.size > MAX_CONVERSATION_FILE_CHANGES_CACHE_ENTRIES) {
        const oldestKey = fileChangesRequestCache.keys().next().value;
        if (oldestKey === undefined) break;
        fileChangesRequestCache.delete(oldestKey);
      }
      return request;
    },
    [fileChanges, fileChangesRequestCache, lease, sessionId],
  );

  const handlePreviewFileRewind = useCallback(
    (target: ConversationRowTarget) => {
      const current = snapshotRef.current;
      if (!sessionId || !current) {
        return Promise.resolve({
          canApply: false,
          safeFiles: [],
          unsafeFiles: [],
          ignoredFiles: [],
        });
      }
      return fileRewindPreview({
        sessionId,
        target,
        baseRevision: current.revision,
        baseLogEpoch: current.logEpoch,
      }).catch((error: unknown) => {
        if (shouldResyncForStaleAuthority(error)) {
          lease?.store?.recoverFromStaleAuthority();
        }
        throw error;
      });
    },
    [fileRewindPreview, lease, sessionId],
  );

  const handleApplyFileRewind = useCallback(
    async (target: ConversationRowTarget) => {
      const current = snapshotRef.current;
      if (!sessionId || !current) {
        throw new Error("Cannot apply file rewind without an active session revision");
      }
      const rewindTarget = resolveConversationRewindTarget(current.rows.window, target.rowId);
      let commandId: string | null = null;
      const ack = await dispatchCommand(
        "applyFileRewind",
        { target },
        sessionId,
        current.revision,
        current.logEpoch,
        undefined,
        undefined,
        (envelope) => {
          commandId = envelope.commandId;
        },
      );
      if (platform && commandId) {
        void reportAppTelemetryEvent(
          platform,
          buildConversationRewindTelemetryEvent({
            action: "file_only",
            sessionId,
            commandId,
            target: rewindTarget,
            ack,
          }),
          "SessionPane",
        );
      }
      return ack;
    },
    [dispatchCommand, platform, sessionId],
  );

  const handleOpenSubagentSession = useCallback(
    (request: OpenSubagentSideTabRequest) => {
      onOpenSubagentSession?.({
        ...request,
        rootSessionId: request.rootSessionId ?? rootSessionId ?? request.parentSessionId,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenSubagentSession, remoteSessionId, rootSessionId, workspaceIdentity, workspacePath],
  );
  const handleOpenSubagentDirectory = useCallback(
    (request: import("@/lib/workspaceSidePane.js").OpenSubagentDirectorySideTabRequest) => {
      if (compactForRemoteControl) return;
      onOpenSubagentDirectory?.({
        ...request,
        rootSessionId: request.rootSessionId ?? rootSessionId ?? request.parentSessionId,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [
      compactForRemoteControl,
      onOpenSubagentDirectory,
      remoteSessionId,
      rootSessionId,
      workspaceIdentity,
      workspacePath,
    ],
  );
  const handleOpenPlanDetail = useCallback(
    (request: OpenPlanDetailSideTabRequest) => {
      onOpenPlanDetail?.({
        ...request,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenPlanDetail, remoteSessionId, workspaceIdentity, workspacePath],
  );
  // Isomorphic with plan-detail: the card emits intent only (runId + toolCallId + display name),
  // while session/workspace identity is always filled in by the host (here); the card never knows the scope.
  const handleOpenWorkflowRun = useCallback(
    (request: OpenWorkflowRunSideTabRequest) => {
      onOpenWorkflowRun?.({
        ...request,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenWorkflowRun, remoteSessionId, workspaceIdentity, workspacePath],
  );
  // Pill -> subagent transcript: same shape as plan-detail/workflow-run; the card yields only the instance identity, scope filled in here.
  const handleOpenWorkflowActorSession = useCallback(
    (request: OpenWorkflowActorSessionSideTabRequest) => {
      onOpenWorkflowActorSession?.({
        ...request,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenWorkflowActorSession, remoteSessionId, workspaceIdentity, workspacePath],
  );
  // Script pill, same shape: the card yields run + origin row + phase; scope filled in here.
  const handleOpenWorkflowWorkspace = useCallback(
    (request: OpenWorkflowWorkspaceSideTabRequest) => {
      onOpenWorkflowWorkspace?.({
        ...request,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenWorkflowWorkspace, remoteSessionId, workspaceIdentity, workspacePath],
  );
  // Artifact chip mirrors run detail: card/notification row emit intent only; scope filled in here.
  const handleOpenWorkflowArtifact = useCallback(
    (request: OpenWorkflowArtifactSideTabRequest) => {
      onOpenWorkflowArtifact?.({
        ...request,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenWorkflowArtifact, remoteSessionId, workspaceIdentity, workspacePath],
  );
  // Tool card -> workflow run association. The authoritative source is each run's toolCallId in the workflowRuns projection
  // (the schema comment names it the tool-card-to-detail join key); a tool row's own output under v4
  // is just the prose picked out by formatCreateWorkflowModelContent -- the structured fields are gone.
  //
  // The value is more than runId: a run-state card renders status text and step counts, so the join precomputes the summary in one pass
  // (counting rules in buildWorkflowRunByToolCallId; its unit tests exhaust the settled/observed semantics).
  // The projection is no longer empty after a restart: CLI cold materialization replays the journal into the same reducer,
  // so the card join reads the projection only and no longer merges the discovery query. That query keeps one use here --
  //
  // `limit` and `refreshKey` serve the task list's finished-workflows footer row:
  // - depth mirrors the run catalog page's constant, or the footer count and the page rows drift apart;
  // - the trigger is the **same derived function** (run count + settled count), keeping footer and catalog freshness aligned;
  //   subscribing to the projection `revision` would turn one paged read into a stream chasing node events.
  const workflowRunJournalSummaries = useWorkflowRunJournalSummaries({
    sessionId,
    // Root cause (observed 2026-08-24): nested read-only transcripts (dwf actor/subagent) are SessionPanes
    // too; blind queries ask a parent-session-keyed journal with a child id, and the CLI cold-session
    // prestep then materializes a second ghost runtime for the running detached actor, double-writing event
    // logs while the live view freezes at worked-xx-seconds. Read-only panes consume neither the join
    // fallback nor the task-list footer -- skip them entirely.
    enabled: !readOnly && runtimeReady,
    live: state.status === "live" && runtimeReady,
    limit: WORKFLOW_RUN_DIRECTORY_LIMIT,
    refreshKey: workflowRunDirectoryRefreshKey(snapshot?.workflowRuns?.runs),
  });
  const endedWorkflowRunCount = useMemo(
    () => countEndedWorkflowRuns(workflowRunJournalSummaries ?? null),
    [workflowRunJournalSummaries],
  );
  const workflowRunByToolCallId = useMemo(
    () => buildWorkflowRunByToolCallId(snapshot?.workflowRuns?.runs),
    [snapshot?.workflowRuns],
  );
  // runId-keyed sibling table: the join entry for ResumeWorkflowRun tool rows (display carries the runId, while the projection's
  // toolCallId stays on the original CreateWorkflow row across resumes, so resume rows are unreachable via toolCallId).
  const workflowRunByRunId = useMemo(
    () => buildWorkflowRunByRunId(snapshot?.workflowRuns?.runs),
    [snapshot?.workflowRuns],
  );
  // Origin toolCallId -> static graph: the graph belongs to the run, and run cards from all three origins
  // fetch it from this one table. Built in a single pass over the row window, rebuilt with it.
  const selectWorkflowRows = useShallow(selectWorkflowJoinRowsInPartition);
  const workflowRows = selectWorkflowRows(rowsPartition);
  const workflowGraphByToolCallId = useMemo(
    () => buildWorkflowGraphByToolCallId(workflowRows),
    [workflowRows],
  );
  // runId -> latest valid completed-script graph (docs/dynamic-workflow/presentation.md, Holes on the timeline): after completion,
  // the run card and side panel read it here. Built in a single pass over the row window, rebuilt with it.
  const workflowFillGraphByRunId = useMemo(
    () => buildWorkflowFillGraphByRunId(workflowRows),
    [workflowRows],
  );
  // Workflow tool row -> draft slot: both the draft number and
  // whether-a-newer-draft-follows are readable only from row order; built in a single pass over the row window, rebuilt with it.
  const workflowDraftByToolCallId = useMemo(
    () => buildWorkflowDraftByToolCallId(workflowRows),
    [workflowRows],
  );
  // runId -> SaveWorkflow candidates that claimed it in the transcript (docs/dynamic-workflow/transcript-and-notifications.md,
  // Which workflow a run is saved as, rule 1). Built in a single pass over the row window, rebuilt with it.
  const workflowSaveCandidatesByRunId = useMemo(
    () => buildWorkflowSaveCandidatesByRunId(workflowRows),
    [workflowRows],
  );
  // Join table for Waiting->Answered upgrades in the Workflow notification manifest (runId -> parked qid set).
  const workflowRunPendingQuestionsByRunId = useMemo(
    () => buildWorkflowRunPendingQuestionsByRunId(snapshot?.workflowRuns?.runs),
    [snapshot?.workflowRuns],
  );
  // Detail-page entry (rows in the panel's Workflows section). A row hands over only which run to open (runId + toolCallId);
  // identity is filled in here as before -- the same handler as tool cards, no second open path.
  const handleOpenWorkflowRunFromPanel = useCallback(
    (target: ConversationStatusPanelWorkflowRunTarget) => {
      if (!sessionId) return;
      handleOpenWorkflowRun({ ...target, parentSessionId: sessionId });
    },
    [handleOpenWorkflowRun, sessionId],
  );
  // Run-directory entry (the same footer row). Also fills in scope only; no extra open path here.
  const handleOpenWorkflowRunDirectoryFromPanel = useCallback(
    (request: OpenWorkflowRunDirectorySideTabRequest) => {
      onOpenWorkflowRunDirectory?.({
        ...request,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
      });
    },
    [onOpenWorkflowRunDirectory, remoteSessionId, workspaceIdentity, workspacePath],
  );
  const handleAddSelectionToCurrentTask = useCallback(
    (reference: ConversationSelectionReference) => {
      if (!sessionId) return undefined;
      // Returns the append result: over the annotation budget the popup keeps the input and warns instead of silently dropping the user's note.
      return dispatchConversationSelectionAdd({
        targetSessionId: sessionId,
        workspaceKey,
        reference,
      });
    },
    [sessionId, workspaceKey],
  );
  const handleOpenSelectionSideConversation = useCallback(
    async (reference?: ConversationSelectionReference, forceNew = false) => {
      if (!sessionId || !selectionSideChatKey || !onOpenSelectionSideChat) return;
      try {
        let targetChildSessionId = reference && !forceNew ? activeSelectionSideChatSessionId : null;
        let replacesChildSessionId: string | undefined;
        if (targetChildSessionId) {
          try {
            await zcodeSessionService.readSession({
              workspacePath,
              ...(workspaceIdentity ? { workspaceIdentity } : {}),
              sessionId: targetChildSessionId,
              messageLimit: 1,
            });
          } catch (error) {
            if (!String(error).includes("sessionNotFound")) throw error;
            // With multiples open, the tab id includes the child; the old singleton relied on a new child overwriting the same parent tab,
            // which no longer removes stale entries. Carry replacesChildSessionId so the host deletes and reopens atomically.
            replacesChildSessionId = targetChildSessionId;
            clearSelectionSideChat(targetChildSessionId);
            clearConversationSelectionReferenceScope(targetChildSessionId, workspaceKey);
            targetChildSessionId = null;
          }
        }

        if (targetChildSessionId) {
          onOpenSelectionSideChat({
            workspacePath,
            ...(workspaceIdentity ? { workspaceIdentity } : {}),
            ...(remoteSessionId ? { remoteSessionId } : {}),
            parentSessionId: sessionId,
            childSessionId: targetChildSessionId,
          });
          if (reference) {
            dispatchConversationSelectionAdd({
              targetSessionId: targetChildSessionId,
              workspaceKey,
              reference,
            });
          }
          return;
        }

        const childSessionId = await createSelectionSideChat(selectionSideChatKey, async () => {
          const ack = await dispatchCommand("createSelectionSideSession", {}, sessionId);
          if (
            (ack.status !== "accepted" && ack.status !== "duplicate") ||
            ack.result?.type !== "createSelectionSideSession"
          ) {
            throw new Error(ack.reasonCode ?? "createSelectionSideSession rejected");
          }
          return ack.result.sessionId;
        });
        onOpenSelectionSideChat({
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
          ...(remoteSessionId ? { remoteSessionId } : {}),
          parentSessionId: sessionId,
          childSessionId,
          ...(replacesChildSessionId ? { replacesChildSessionId } : {}),
        });
        if (reference) {
          dispatchConversationSelectionAdd({
            targetSessionId: childSessionId,
            workspaceKey,
            reference,
          });
        }
      } catch (error) {
        logger.warn("[v4-pane] failed to create selection side session", {
          error: error instanceof Error ? error.message : String(error),
          parentSessionId: sessionId,
          workspaceKey,
        });
      }
    },
    [
      activeSelectionSideChatSessionId,
      dispatchCommand,
      onOpenSelectionSideChat,
      remoteSessionId,
      selectionSideChatKey,
      sessionId,
      workspaceIdentity,
      workspaceKey,
      workspacePath,
      zcodeSessionService,
    ],
  );

  const handleOpenSelectionSideConversationWithPrompt = useCallback(
    async (text: string, telemetrySeed?: ConversationPromptTelemetrySeed): Promise<boolean> => {
      if (!sessionId || !selectionSideChatKey || !onOpenSelectionSideChat) {
        throw new Error("selection side chat is unavailable");
      }
      const inherited = resolveSelectionSideInheritedModel(
        snapshotRef.current?.config,
        modelSelectionView,
      );
      const chosen = inherited ? await recommendStartPlan(inherited) : undefined;
      if (chosen === null) return false;
      const modelSelection = chosen && chosen !== inherited ? chosen : undefined;
      // A parameterized command always spawns a new child; retrying the same text before the ACK reuses the pending entry,
      // while different text must not merge with a bare `/side` or another prompt.
      const pendingKey = `${selectionSideChatKey}\u0000prompt\u0000${text}`;
      const childSessionId = await createSelectionSideChat(pendingKey, async () => {
        const ack = await dispatchCommand(
          "createSelectionSideSession",
          { firstInput: { text, ...(modelSelection ? { modelSelection } : {}) } },
          sessionId,
          undefined,
          undefined,
          telemetrySeed,
        );
        if (
          (ack.status !== "accepted" && ack.status !== "duplicate") ||
          ack.result?.type !== "createSelectionSideSession"
        ) {
          throw new Error(ack.reasonCode ?? "createSelectionSideSession rejected");
        }
        return ack.result.sessionId;
      });
      onOpenSelectionSideChat({
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
        parentSessionId: sessionId,
        childSessionId,
      });
      return true;
    },
    [
      dispatchCommand,
      modelSelectionView,
      recommendStartPlan,
      onOpenSelectionSideChat,
      remoteSessionId,
      selectionSideChatKey,
      sessionId,
      workspaceIdentity,
      workspacePath,
    ],
  );

  useEffect(() => {
    if (
      !selectionSideChatKey ||
      !sessionId ||
      readOnly ||
      selectionSideChat ||
      isMobileTextInputViewport ||
      !onOpenSelectionSideChat
    ) {
      return;
    }

    // The side pane's fixed entry has no session provider; register only the command orchestration the main pane already has.
    // Keep it registered even while the parent is blocked on Permission/AskUser, so the direct entry can still create/activate the side pane.
    return registerSelectionSideChatOpener(
      selectionSideChatKey,
      // A merge once dropped the reference, leaving Markdown entries with blank side panes; reuse the existing reference routing.
      (reference) => handleOpenSelectionSideConversation(reference, !reference),
      focused,
      Boolean(blockingInteractionId) || selectionSideActionBlocked,
    );
  }, [
    blockingInteractionId,
    selectionSideActionBlocked,
    focused,
    handleOpenSelectionSideConversation,
    isMobileTextInputViewport,
    onOpenSelectionSideChat,
    readOnly,
    selectionSideChat,
    selectionSideChatKey,
    sessionId,
  ]);

  const cliSlashCommandNames = useMemo(
    () =>
      new Set(
        (slashCommands ?? []).map((command) =>
          normalizeSlashCommandValue(command.name).toLowerCase(),
        ),
      ),
    [slashCommands],
  );
  const availableSelectionSideSlashCommandNames = useMemo(
    () => ["side", "btw"].filter((name) => !cliSlashCommandNames.has(name)),
    [cliSlashCommandNames],
  );

  // Picking a plan flips the standard Composer toggle immediately instead of parsing the text at send
  // time; the local action entry is shared with /side.
  const appSlashCommands = useMemo<AppSlashCommand[] | undefined>(() => {
    if (readOnly) return undefined;
    const reloadActions: AppSlashCommand[] = sessionId
      ? [
          {
            value: "reload",
            recovery: true,
            description: intl.formatMessage({ id: "chat.slash.app.reload.description" }),
            keywords: ["reload", "restart", "重启"],
            run: taskRestart.restart,
          },
        ]
      : [];
    const planAction: AppSlashCommand = {
      value: "plan",
      label: intl.formatMessage({ id: "chat.slash.app.plan.label" }),
      description: intl.formatMessage({ id: "chat.slash.app.plan.description" }),
      keywords: ["plan", "计划", "计划模式"],
      run: () => handleDraftSwitchMode("plan"),
    };
    if (
      !sessionId ||
      !onOpenSelectionSideChat ||
      !shouldOfferSideSlashCommand({
        isDraft: sessionId === null,
        selectionSideChat,
        readOnly,
        isMobileViewport: isMobileTextInputViewport,
      })
    ) {
      return [...reloadActions, planAction];
    }
    const openNewSelectionSideChat = () => {
      void handleOpenSelectionSideConversation(undefined, true);
    };
    // Keywords always include the Chinese aliases alongside the English ones, so side/btw and the Chinese terms match in any locale.
    // `/btw` is an equivalent alias of `/side` for different typing habits; both render as separate entries.
    const sharedKeywords = ["side", "btw", "side chat", "auxiliary", "辅助对话", "辅助", "侧边"];
    const description = intl.formatMessage({ id: "chat.slash.app.side.description" });
    return [
      ...reloadActions,
      planAction,
      ...[
        { value: "side", description, keywords: sharedKeywords, run: openNewSelectionSideChat },
        { value: "btw", description, keywords: sharedKeywords, run: openNewSelectionSideChat },
      ].filter((command) => !cliSlashCommandNames.has(command.value)),
    ];
  }, [
    taskRestart.restart,
    cliSlashCommandNames,
    handleDraftSwitchMode,
    handleOpenSelectionSideConversation,
    intl,
    isMobileTextInputViewport,
    onOpenSelectionSideChat,
    readOnly,
    selectionSideChat,
    sessionId,
  ]);

  const chatLoadingBlockedByInteraction = hasChatLoadingBlockingInteraction(
    snapshot?.pendingInteractions ?? [],
  );
  const chatLoadingBlockedByActiveWork = hasChatLoadingBlockingActiveWork(
    snapshot?.control.activeWorks ?? [],
  );
  // Subagent detail conversation content stays read-only; file undo restores the workspace and is
  // gated as its own capability. The session lock (running/compact/pending interaction) lives only in
  // availability.rewindFiles; a row's canRewindFiles only says whether that turn is rewindable at all
  // (02-projection, session locks and per-row eligibility). Older CLIs omit the key with the lock still
  // row-carried, so a missing key counts as allowed.
  const fileRewindLocked = snapshot?.availability.rewindFiles?.allowed === false;
  const fileRewindAllowedByPane = !readOnly || allowWorkspaceFileRewind;
  const workspaceFileRewindEnabled = fileRewindAllowedByPane && !fileRewindLocked;
  // The locked hint only targets the "unlock and immediately rewind" case; read-only panes and
  // not-ready runtimes stay silent (docs/ui/task-file-change-summary.md).
  const fileRewindLockedHint = runtimeReady && fileRewindAllowedByPane && fileRewindLocked;
  // cancelBackgroundWork: the Cancel entry on start/background task cards. Defined before the rowContext memo
  // so the memo can bind it (onOpenWorkflowRun is likewise pre-memo); not dispatched in read-only mode.
  const handleCancelBackgroundWork = useCallback(
    (workId: string) => {
      if (!sessionId) return;
      void dispatchCommand("cancelBackgroundWork", { workId }, sessionId).then((ack) => {
        if (ack.status !== "accepted" && ack.status !== "noop") {
          logger.warn(
            `[v4-pane] cancelBackgroundWork rejected: ${ack.status} ${ack.reasonCode ?? ""}`,
          );
        }
      });
    },
    [dispatchCommand, sessionId],
  );

  const pendingSubagentStopsRef = useRef(
    new Map<
      string,
      { sessionId: string; childSessionId: string; executionId: string; revision: number }
    >(),
  );
  const [pendingSubagentStops, setPendingSubagentStops] = useState<
    ReadonlyMap<
      string,
      { sessionId: string; childSessionId: string; executionId: string; revision: number }
    >
  >(pendingSubagentStopsRef.current);
  const handleStopSubagent = useCallback(
    (control: { taskId: string; executionId: string }) => {
      const current = snapshotRef.current;
      const row = current?.subagents?.running.find(
        (candidate) =>
          candidate.stopControl?.taskId === control.taskId &&
          candidate.stopControl.executionId === control.executionId,
      );
      if (!sessionId || readOnly || current?.sessionId !== sessionId || !row) return;
      const key = JSON.stringify([
        sessionId,
        row.childSessionId,
        control.taskId,
        control.executionId,
      ]);
      if (pendingSubagentStopsRef.current.has(key)) return;
      // An accepted ACK is not a finished execution; the entry stays locked until the authoritative projection drops it, preventing double-stops from rapid clicks.
      const next = new Map(pendingSubagentStopsRef.current);
      next.set(key, {
        sessionId,
        childSessionId: row.childSessionId,
        executionId: control.executionId,
        revision: current.subagents?.revision ?? 0,
      });
      pendingSubagentStopsRef.current = next;
      setPendingSubagentStops(next);
      const reportFailure = (reason: unknown) => {
        if (pendingSubagentStopsRef.current.has(key)) {
          const next = new Map(pendingSubagentStopsRef.current);
          next.delete(key);
          pendingSubagentStopsRef.current = next;
          setPendingSubagentStops(next);
        }
        logger.warn("[v4-pane] stopSubagent failed", { ...control, sessionId, reason });
        if (sessionIdRef.current === sessionId) {
          toast(intl.formatMessage({ id: "chat.summaryPanel.stopSubagentFailed" }));
        }
      };
      void dispatchCommand("stopSubagent", control, sessionId)
        .then((ack) => {
          if (ack.status !== "accepted") {
            reportFailure(`${ack.status} ${ack.reasonCode ?? ""}`);
          }
        })
        .catch(reportFailure);
    },
    [dispatchCommand, intl, readOnly, sessionId],
  );

  // Dynamic-workflow rollout snapshot: a read-only store,
  // fetched once in Root. While unavailable enabled is false and it counts as a miss.
  const { enabled: dynamicWorkflowEnabled } = useDynamicWorkflowAvailability();

  // resumeWorkflowRun: the Resume action on tool-card footers. Same v4 command as the
  // detail page, without baseRevision; `name` feeds the resumed run completion notification subject.
  const handleResumeWorkflowRun = useCallback(
    (workId: string, name?: string) => {
      if (!sessionId) return;
      void dispatchCommand(
        "resumeWorkflowRun",
        { workId, ...(name ? { name } : {}) },
        sessionId,
      ).then((ack) => {
        if (ack.status !== "accepted" && ack.status !== "noop") {
          logger.warn(
            `[v4-pane] resumeWorkflowRun rejected: ${ack.status} ${ack.reasonCode ?? ""}`,
          );
        }
      });
    },
    [dispatchCommand, sessionId],
  );

  // amendWorkflowRunSettings: Configure on the run card. The ACK returns to the dialog - rejection reasons render there, not as a console warn. Same gate as Resume.
  const handleAmendWorkflowRunSettings = useCallback(
    (workId: string, change: WorkflowRunSettingsChange): Promise<CommandAck> =>
      dispatchCommand("amendWorkflowRunSettings", { workId, ...change }, sessionId),
    [dispatchCommand, sessionId],
  );
  const workflowSessionModel = useMemo(
    () => workflowSessionModelOf(snapshot?.sessionId === sessionId ? snapshot?.config : undefined),
    [sessionId, snapshot?.config, snapshot?.sessionId],
  );

  /**
   * Send path for the let-ZCode-summarize-and-save user message (docs/dynamic-workflow/transcript-and-notifications.md,
   * The message the lead sends): the same precedent as the hub's promote-to-global -- GUI writes, auto-sends, no extra confirmation.
   *
   * routed through a ref instead of referencing `handleSendText` directly: the latter is defined further down, while the rowContext memo
   * factory runs in the same render pass, so a direct reference would hit the TDZ. The ref is assigned during render; clicks always come after mount.
   */
  const sendTextRef = useRef<typeof handleSendText | null>(null);
  const handleSendWorkflowSaveRequest = useCallback(async (text: string) => {
    const send = sendTextRef.current;
    if (send === null) throw new Error("send path not mounted");
    const result = await send(text);
    // If blocked (busy confirming something else, queue paused for confirmation) it was not handed to ZCode: throw back to the popup so it stays put.
    if (result !== "sent") throw new Error(`workflow save request not sent: ${result}`);
  }, []);

  const rowContext = useMemo<ConversationRowRenderContext>(
    () => ({
      workspacePath,
      workspaceHomePath,
      workspaceIdentity,
      workspaceRemoteSessionId: remoteSessionId ?? undefined,
      modelSelectionView: modelSelectionDisplayView,
      logEpoch: snapshot?.logEpoch,
      theme,
      codePreviewSettings,
      sessionId,
      rootSessionId: rootSessionId ?? sessionId,
      compactForRemoteControl,
      chatLoadingBlockedByActiveWork,
      chatLoadingBlockedByInteraction,
      messageStreamShowReasoning,
      messageStreamShowTodos,
      onNavigateToRow: handleNavigateToRow,
      onOpenBrowserUrl,
      onOpenAutomationsMain,
      onOpenCodeViewer,
      onAutoOpenAssistantPptx: runtimeReady ? handleAutoOpenAssistantPptx : undefined,
      assistantPreviewPptxAutoOpenTarget,
      onOpenFileLink,
      onOpenSubagentSession:
        runtimeReady && onOpenSubagentSession ? handleOpenSubagentSession : undefined,
      onOpenPlanDetail: runtimeReady && onOpenPlanDetail ? handleOpenPlanDetail : undefined,
      onOpenWorkflowRun: runtimeReady && onOpenWorkflowRun ? handleOpenWorkflowRun : undefined,
      onOpenWorkflowActor:
        runtimeReady && onOpenWorkflowActorSession ? handleOpenWorkflowActorSession : undefined,
      onOpenWorkflowWorkspace:
        runtimeReady && onOpenWorkflowWorkspace ? handleOpenWorkflowWorkspace : undefined,
      onOpenWorkflowArtifact:
        runtimeReady && onOpenWorkflowArtifact ? handleOpenWorkflowArtifact : undefined,
      onCancelBackgroundWork: readOnly || !runtimeReady ? undefined : handleCancelBackgroundWork,
      // The single supplier that brings Resume into session context; the rollout and read-only gates
      // both live in resolveWorkflowResumeHandler, so breaking here hides the tool-card footer and
      // summary-card buttons at once.
      onResumeWorkflowRun: resolveWorkflowResumeHandler({
        readOnly: readOnly || !runtimeReady,
        dynamicWorkflowEnabled,
        handler: handleResumeWorkflowRun,
      }),
      onAmendWorkflowRunSettings:
        runtimeReady && sessionId
          ? resolveWorkflowResumeHandler({
              readOnly,
              dynamicWorkflowEnabled,
              handler: handleAmendWorkflowRunSettings,
            })
          : undefined,
      // Save shares Resume's gate and single supplier: writing the file and starting the engine both
      // go wherever Resume goes (docs/dynamic-workflow/launch.md, "Gray release"). The chip bypasses
      // the gate; it is a plain fact.
      onSendWorkflowSaveRequest:
        runtimeReady && sessionId
          ? resolveWorkflowResumeHandler({
              readOnly,
              dynamicWorkflowEnabled,
              handler: handleSendWorkflowSaveRequest,
            })
          : undefined,
      workflowSaveCandidatesByRunId,
      ...(workflowSessionModel === undefined ? {} : { workflowSessionModel }),
      workflowRunByToolCallId,
      workflowRunByRunId,
      workflowRunPendingQuestionsByRunId,
      workflowGraphByToolCallId,
      workflowFillGraphByRunId,
      workflowDraftByToolCallId,
      fetchFileChanges: runtimeReady ? handleFetchFileChanges : undefined,
      previewFileRewind:
        runtimeReady && workspaceFileRewindEnabled ? handlePreviewFileRewind : undefined,
      applyFileRewind:
        runtimeReady && workspaceFileRewindEnabled ? handleApplyFileRewind : undefined,
      fileRewindLocked: fileRewindLockedHint,
      readAttachment: runtimeReady ? attachmentRead : undefined,
      readAttachmentRange: runtimeReady ? attachmentReadRange : undefined,
    }),
    [
      workspacePath,
      workspaceHomePath,
      workspaceIdentity,
      remoteSessionId,
      modelSelectionDisplayView,
      snapshot?.logEpoch,
      theme,
      codePreviewSettings,
      sessionId,
      rootSessionId,
      compactForRemoteControl,
      chatLoadingBlockedByActiveWork,
      chatLoadingBlockedByInteraction,
      messageStreamShowReasoning,
      messageStreamShowTodos,
      handleNavigateToRow,
      onOpenBrowserUrl,
      onOpenAutomationsMain,
      onOpenCodeViewer,
      handleAutoOpenAssistantPptx,
      assistantPreviewPptxAutoOpenTarget,
      onOpenFileLink,
      onOpenSubagentSession,
      handleOpenSubagentSession,
      onOpenPlanDetail,
      handleOpenPlanDetail,
      onOpenWorkflowRun,
      handleOpenWorkflowRun,
      onOpenWorkflowActorSession,
      handleOpenWorkflowActorSession,
      onOpenWorkflowWorkspace,
      handleOpenWorkflowWorkspace,
      onOpenWorkflowArtifact,
      handleOpenWorkflowArtifact,
      readOnly,
      runtimeReady,
      handleCancelBackgroundWork,
      dynamicWorkflowEnabled,
      handleResumeWorkflowRun,
      handleAmendWorkflowRunSettings,
      handleSendWorkflowSaveRequest,
      workflowSaveCandidatesByRunId,
      workflowSessionModel,
      workflowRunByToolCallId,
      workflowRunByRunId,
      workflowRunPendingQuestionsByRunId,
      workflowGraphByToolCallId,
      workflowFillGraphByRunId,
      workflowDraftByToolCallId,
      workspaceFileRewindEnabled,
      fileRewindLockedHint,
      handleFetchFileChanges,
      handlePreviewFileRewind,
      handleApplyFileRewind,
      attachmentRead,
      attachmentReadRange,
    ],
  );

  // -- Draft-state v4 draft session prewarm (m5) --
  // While the pane has no session, create a phase=draft session in the background as the prewarm carrier: config written via CAS, reused at first send.
  // External binding semantics are unchanged (shell activeTaskId stays null); the prewarm session is only the pane-internal effective subscription target.
  const { binding: prewarmBinding, waitForSession: waitForDraftSession } = useDraftSessionPrewarm({
    // Worktree drafts do not prewarm: the session is created by the Host once the worktree exists and
    // the cwd is fixed in one shot (spec 3.2).
    enabled:
      sessionId === null && draftAgentStartupAllowed && !recoveringDraft && !draftWorktreeEnabled,
    workspaceKey,
    paneId,
    invalidationVersion: draftRuntimeInvalidationVersion,
    // SessionDataLayer comes from the workspace connection registry: panes/remounts on the same transport generation
    // share one identity; a new sendCommand from a rebuilt provider wrapper must not be misread as a transport generation change.
    transportIdentity: layer,
    dispatchCommand,
    // The prewarm session consumes only the current Root Composer Draft one-shot initialization result.
    resolveInitialConfig: resolveInitialDraftConfig,
  });
  const prewarmBindingRef = useRef(prewarmBinding);
  prewarmBindingRef.current = prewarmBinding;
  const prewarmSessionId = prewarmBinding?.sessionId ?? null;
  // A runtime generation change (CUA Helper readiness, liveness recovery, etc. triggering workspace-dispose) wipes draft-state sessions
  // that never persisted. Block sends during the rebuild, or attachments hang off a vanished session (sessionNotFound).
  const { rebuilding: draftRuntimeRebuilding } = useDraftRuntimeRebuildGate({
    enabled: sessionId === null,
    onRuntimeRestart,
    onRuntimeLifecycle,
    prewarmSessionId,
    workspaceIdentity,
    workspacePath,
  });
  const ensureDraftPrewarmConfigBeforeSendRef = useRef<(targetSessionId: string) => Promise<void>>(
    async () => undefined,
  );
  const effectiveSessionId = sessionId ?? recoveringDraft?.sessionId ?? prewarmSessionId;
  const pluginUiRuntimeReady = Boolean(
    effectiveSessionId &&
    lease?.sessionId === effectiveSessionId &&
    snapshot?.sessionId === effectiveSessionId &&
    (!snapshot.runtimeInitialization || snapshot.runtimeInitialization.status === "ready"),
  );
  useEffect(() => {
    if (sessionId === null && effectiveSessionId && pluginUiRuntimeReady && snapshot) {
      observeDraftPermissionGrant(effectiveSessionId, snapshot.config);
    }
  }, [
    sessionId,
    effectiveSessionId,
    pluginUiRuntimeReady,
    snapshot?.config,
    observeDraftPermissionGrant,
  ]);
  useLayoutEffect(() => {
    if (!effectiveSessionId || !pluginUiRuntimeReady || readOnly) return;
    return registerPluginUiPaneSession(
      paneId,
      sessionId,
      {
        workspacePath,
        workspaceIdentity,
        remoteSessionId: remoteSessionId ?? undefined,
        sessionId: effectiveSessionId,
      },
      sessionId === null ? prewarmBinding?.retain : undefined,
    );
  }, [
    paneId,
    sessionId,
    effectiveSessionId,
    pluginUiRuntimeReady,
    workspacePath,
    workspaceIdentity,
    remoteSessionId,
    readOnly,
    prewarmBinding,
  ]);
  // Extension screen-session report (docs/plugins/extension-host.md 3.4, 9): only the local workspace's primary conversation pane reports,
  // observer views and assistant panes do not. Drafts add the picked model: it lives only in the renderer, and the Window Host uses it to dry-run context.
  useExtensionWorkbenchPane(
    effectiveSessionId &&
      !readOnly &&
      !selectionSideChat &&
      !rootSessionId &&
      !remoteSessionId &&
      !(workspaceIdentity && isRemoteWorkspaceIdentity(workspaceIdentity))
      ? {
          paneId,
          sessionId: effectiveSessionId,
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
          isDraft: sessionId === null,
          focused,
          ...(sessionId === null && draftConfig.modelSelection
            ? { draftModel: draftConfig.modelSelection }
            : {}),
        }
      : null,
  );
  const openPluginUi = useOpenPluginUi();
  const pluginUiOpenRequest = useZCodeSessionStore(
    (store) => store.getWorkspaceState(workspacePath, workspaceIdentity).pluginUiOpenRequest,
  );
  useEffect(() => {
    if (
      !pluginUiOpenRequest ||
      paneId !== V4_PRIMARY_PANE_ID ||
      !focused ||
      sessionId !== null ||
      readOnly
    )
      return;
    const store = useZCodeSessionStore.getState();
    // The request belongs to the original draft generation; StrictMode replays and config changes must not let an old request open the new session.
    if (
      store.getWorkspaceState(workspacePath, workspaceIdentity).pluginUiOpenRequest !==
      pluginUiOpenRequest
    )
      return;
    if (pluginUiOpenRequest.invalidationVersion !== draftRuntimeInvalidationVersion) {
      store.clearPluginUiOpenRequest(
        workspacePath,
        pluginUiOpenRequest.requestId,
        workspaceIdentity,
      );
      return;
    }
    if (!pluginUiRuntimeReady || !effectiveSessionId || !openPluginUi) return;
    store.clearPluginUiOpenRequest(workspacePath, pluginUiOpenRequest.requestId, workspaceIdentity);
    const {
      requestId: _requestId,
      invalidationVersion: _version,
      ...request
    } = pluginUiOpenRequest;
    openPluginUi({ ...request, parentSessionId: effectiveSessionId });
  }, [
    pluginUiOpenRequest,
    paneId,
    focused,
    sessionId,
    readOnly,
    workspacePath,
    workspaceIdentity,
    draftRuntimeInvalidationVersion,
    pluginUiRuntimeReady,
    effectiveSessionId,
    openPluginUi,
  ]);

  useEffect(() => {
    if (!recoveringDraft?.commandId || !remoteAvailable) return;
    let current = true;
    const commandId = recoveringDraft.commandId;
    const off = pendingCommandRegistry.subscribeResolution(commandId, (resolution) => {
      if (!current) return;
      if (
        resolution === "accepted" ||
        resolution === "duplicate" ||
        resolution === "authoritative"
      ) {
        const entry = pendingCommandRegistry.findCommand(commandId);
        const recoveredSessionId = entry?.sessionId ?? recoveringDraft.sessionId;
        if (recoveredSessionId)
          void handleDraftSessionCreated(
            recoveredSessionId,
            entry?.clientContext?.sessionCreateSource,
            commandId,
            entry?.clientContext?.taskGroupId,
          );
      } else if (resolution === "failed" || resolution === "discarded") {
        setResolvedDraftCommand(commandId);
      }
    });
    void pendingCommandRegistry
      .reconcileSession(
        pendingCommandRegistry.findCommand(commandId)?.sessionId ??
          recoveringDraft.sessionId ??
          null,
        (params) => layer.queryCommands(params),
        workspaceIdentity?.trim() || workspacePath,
      )
      .catch((error) => {
        logger.warn("[v4-composer] first-send recovery query failed; draft identity kept", error);
      });
    return () => {
      current = false;
      off();
    };
  }, [
    recoveringDraft,
    remoteAvailable,
    layer,
    handleDraftSessionCreated,
    newTaskComposerScope,
    workspacePath,
    workspaceIdentity,
  ]);
  const showModelChangeNotice = useCallback(
    (sourceModel: ModelSelectionSource | null, targetModel: ModelSelectionSource) => {
      // Cause: a draft has no real session yet and the model choice is already visible in the composer;
      // re-popping the switch result would misreport init/prewarm fallback as an in-session switch.
      if (sessionId === null) {
        return;
      }

      const fromProviderId = sourceModel?.provider ?? "";
      const fromModelId = sourceModel?.model ?? "";
      const providerChanged = Boolean(
        fromProviderId && targetModel.provider && fromProviderId !== targetModel.provider,
      );
      if (
        !fromModelId ||
        !targetModel.model ||
        (fromModelId === targetModel.model && !providerChanged)
      ) {
        return;
      }

      const fromProvider = resolveProviderLabel(fromProviderId, modelSelectionView);
      const toProvider = resolveProviderLabel(targetModel.provider, modelSelectionView);
      const fromModel = formatModelChangeLabel(fromProviderId, fromProvider, fromModelId, intl);
      const toModel = formatModelChangeLabel(
        targetModel.provider,
        toProvider,
        targetModel.model,
        intl,
      );
      toast(intl.formatMessage({ id: "chat.modelChangeNotice.changed" }, { fromModel, toModel }));
    },
    [intl, modelSelectionView, sessionId],
  );

  const handleOnlineModelTransition = useCallback(
    (
      subscribedSessionId: string,
      _store: SessionLease["store"],
      transition: SessionModelTransition,
    ) => {
      if (!focused || subscribedSessionId !== effectiveSessionId) return;
      // Cause: fallback notices and preference promotion used to be driven separately by online events and any
      // snapshot diff, letting recovery/history projections silently rewrite the next draft. Both now consume only the store's
      // deliveryKind-deduplicated realtime online event.
      showModelChangeNotice(transition.from, transition.to);
    },
    [
      effectiveSessionId,
      focused,
      provider,
      sessionId,
      showModelChangeNotice,
      workspaceIdentity,
      workspaceKey,
      workspacePath,
    ],
  );
  const onlineModelTransitionHandlerRef = useRef(handleOnlineModelTransition);
  useLayoutEffect(() => {
    onlineModelTransitionHandlerRef.current = handleOnlineModelTransition;
  }, [handleOnlineModelTransition]);

  const recoverableCommands = usePendingCommandRecovery({
    layer,
    sessionId: effectiveSessionId,
    snapshot,
    status: state.status,
    subscriptionId: state.subscriptionId,
    workspacePath,
    workspaceIdentity,
  });

  useEffect(() => {
    if (!effectiveSessionId) {
      setLease({ sessionId, layer, lease: null });
      return;
    }
    const nextLease = layer.acquire(effectiveSessionId);
    // Cause: acquire starts the connect at once, and activation may release the one-shot online frame before the next effect pass.
    // Subscribe synchronously right after acquire returns -- snapshot replay cannot compensate.
    const offOnlineModelTransition = nextLease.store.onOnlineModelTransition((transition) => {
      onlineModelTransitionHandlerRef.current(effectiveSessionId, nextLease.store, transition);
    });
    setLease({ sessionId, layer, lease: nextLease });
    return () => {
      offOnlineModelTransition();
      nextLease.release();
    };
  }, [layer, effectiveSessionId]);

  useEffect(() => {
    if (!sessionId || !lease || snapshot?.sessionId !== sessionId) return;
    void lease.store.refreshPlans();
  }, [lease, sessionId, snapshot?.sessionId, state.planDirectoryRevision]);

  // Prewarm subscription failure (e.g. the in-memory session died with a CLI restart): drop the stale
  // binding; the next send retries via the owner.
  useEffect(() => {
    if (sessionId === null && prewarmBinding && state.status === "error") {
      logger.warn("[v4-draft-prewarm] prewarm session subscription failed; dropping stale binding", {
        prewarmSessionId: prewarmBinding.sessionId,
        lastError: state.lastError ?? null,
      });
      prewarmBinding.discard();
    }
  }, [prewarmBinding, sessionId, state.lastError, state.status]);

  useEffect(() => {
    if (
      !selectionSideChat ||
      state.status !== "error" ||
      !state.lastError?.includes("sessionNotFound")
    ) {
      return;
    }
    // Side panes are transient UI bindings; clear the tab when the persisted child is gone and rebuild from the parent on the next selection.
    onSelectionSideChatUnavailable?.();
  }, [onSelectionSideChatUnavailable, selectionSideChat, state.lastError, state.status]);

  const settleCurrentQueueInputs = useCallback((targetSessionId: string) => {
    const current = snapshotRef.current;
    if (!current || current.sessionId !== targetSessionId) return;
    for (const item of current.queue.items) {
      pendingCommandRegistry.settle(targetSessionId, item.sourceCommandId);
    }
  }, []);

  const dispatchSlashCommand = useCallback(
    async (
      command: V4VisibleSlashCommand,
      targetSessionId: string,
      baseRevision: number | undefined,
      heldQueueDisposition: "clearQueueAndSend" | "keepQueueAndSend" | undefined,
      expectedHeldQueueItemIds?: readonly string[],
      submission?: ComposerSubmissionConfig,
      onAccepted?: (messageId: string) => void,
    ): Promise<boolean | "confirmationRequired"> => {
      let type: CommandType | null = null;
      let payload: Record<string, unknown> = {};
      // compact is a queueable input command, no CAS; resumeGoal stays CAS.
      let withBaseRevision = false;
      const currentRoutingMode = snapshotRef.current?.inputRouting.mode;
      const compactExpectedToQueue =
        command.kind === "compact" &&
        currentRoutingMode !== undefined &&
        currentRoutingMode !== "startNow";
      switch (command.kind) {
        case "compact":
          type = "compact";
          // The older command dropped the Composer choice, so the summary kept the stale session model; this submission is pinned and later re-picks never write back.
          if (!submission) return false;
          payload = { modelSelection: submission.modelSelection };
          break;
        case "sendGoalCommand":
          type = "sendGoalCommand";
          // A manual merge let /goal re-read the Composer after preparation, clobbering the level frozen at click time.
          // Like sendText, reuse this Submission; later menu edits affect only the next send.
          if (!submission) return false;
          payload = {
            text: command.objective,
            displayText: command.displayText,
            ...submission,
            ...(heldQueueDisposition ? { heldQueueDisposition } : {}),
            ...(expectedHeldQueueItemIds ? { expectedHeldQueueItemIds } : {}),
          };
          break;
        case "resumeGoal":
          type = "resumeGoal";
          withBaseRevision = true;
          break;
        case "sendMissionCommand":
          type = "sendMissionCommand";
          payload = { enabled: command.enabled };
          break;
        case "emptyGoal":
          logger.warn("[v4-pane] /goal needs target text");
          return true;
        case "unsupportedGoal":
          logger.warn(`[v4-pane] unsupported /goal ${command.action}`);
          return true;
        default:
          return false;
      }
      if (withBaseRevision && baseRevision === undefined) {
        logger.warn(`[v4-pane] slash ${command.kind} missing baseRevision`);
        return true;
      }
      const ack = await dispatchCommand(
        type,
        payload,
        targetSessionId,
        withBaseRevision ? baseRevision : undefined,
      );
      if (ack.status === "accepted") onAccepted?.(ack.commandId);
      if (command.kind === "sendMissionCommand" && ack.status === "accepted") {
        toast(
          intl.formatMessage({
            id: command.enabled ? "chat.mission.continuationOn" : "chat.mission.continuationOff",
          }),
        );
      }
      if (ack.reasonCode === "guard.heldQueueConfirmationStale") {
        return "confirmationRequired";
      }
      if (ack.status !== "accepted" && ack.status !== "noop") {
        logger.warn(
          `[v4-pane] slash ${command.kind} rejected: ${ack.status} ${ack.reasonCode ?? ""}`,
        );
        if (command.kind === "compact" && ack.reasonCode === "compactOperationLock") {
          toast(intl.formatMessage({ id: "chat.compact.duplicateBlocked" }));
        } else if (command.kind === "compact" && ack.reasonCode === "activeTurn") {
          // Compatibility with not-yet-upgraded CLIs: old ends still return activeTurn; never silently clear the command twice.
          toast(intl.formatMessage({ id: "chat.compact.runningBlocked" }));
        }
      } else if (command.kind === "compact" && compactExpectedToQueue) {
        toast(intl.formatMessage({ id: "chat.compact.queued" }));
      } else if (heldQueueDisposition === "clearQueueAndSend") {
        settleCurrentQueueInputs(targetSessionId);
      }
      return true;
    },
    [dispatchCommand, intl, settleCurrentQueueInputs],
  );

  const readGroupedDraftId = useCallback(
    () =>
      String(
        useZCodeSessionStore.getState().getWorkspaceState(workspacePath, workspaceIdentity)
          .draftFocusVersion,
      ),
    [workspacePath, workspaceIdentity],
  );
  /**
   * Freeze this send's origin (spec 9.2). Must run synchronously when the send is triggered, before every pre-send await --
   * config barrier, draft model readiness, Start plan recommendation, empty-session creation -- or the origin reads as the post-switch Task.
   */
  const captureHighspeedPaneOrigin = useCallback(
    (): HighspeedPaneOrigin => ({
      sessionId: sessionIdRef.current,
      paneBinding: paneBindingRef.current.generation,
      draftId: sessionIdRef.current === null ? readGroupedDraftId() : null,
    }),
    [readGroupedDraftId],
  );

  const prepareHighspeedTurnFrom = useCallback(
    (origin: HighspeedPaneOrigin): HighspeedTurnPreparer =>
      async (
        taskId: string,
        submissionSelection?: ModelSelection,
      ): Promise<HighspeedPrepareTurnResult | null> => {
        // Rule 15: prepare's selection shares provenance with this submission -- the just-switched model must drive admission on the first send.
        // An older build drew cards from the stale session projection and then overwrote a submission switching to a non-Coding-Plan model
        // with the card model, showing up as boost-picked despite another model being chosen.
        const selection = resolveHighspeedPrepareSelection({
          submissionSelection,
          projectedConfig:
            snapshotRef.current?.sessionId === taskId ? snapshotRef.current.config : null,
          draftConfig: draftConfigRef.current,
          initialDraftConfig: resolveInitialDraftConfig(),
        });
        if (!selection) return null;
        // A boost card reusing the session model must carry the session-effective reasoning level; without it the CLI fails the turn on an incomplete
        // execution choice with Reasoning level is required. Prefer the submission choice's options,
        // then fall back to thought (the CLI-projected effective level); an empty string means this model has no level -- let the service omit options.
        const { provider, model, reasoningLevel } = selection;
        try {
          const sendStartedAt = Date.now();
          const result = await highspeedCardService.prepareTurn({
            taskId,
            providerId: provider,
            model,
            ...(reasoningLevel ? { reasoningLevel } : {}),
            waitBudgetMs: HIGHSPEED_SEND_WAIT_BUDGET_MS,
          });
          if (result.kind === "accelerated") {
            // Root cause: this query only feeds the time-saved display yet used to be awaited inline after a card draw; the monitor-side 15s timeout stretched the
            // 1s send promise to 16s (worst on a new session's first send: session created, body unsent for ages).
            // Now wait best-effort within the remaining send budget; on timeout/failure skip regularTps this turn
            // and let the service layer finish and cache the request for the next turn (spec 3 rule 12, 9.4).
            const regularTps = await readRegularTpsWithinSendBudget({
              read: async () => {
                // The time-saved baseline TPS comes from the Coding Plan usage-health endpoint, whose auth resolves only inside the account access
                // context. Take a fresh snapshot for the currently selected Coding Plan provider instead of subscribing to the config panel
                // (SessionPane need not re-render for it); with no connection or entitlement, hide time-saved entirely.
                const providerSettingsState = getProviderSettingsSnapshot();
                const accountAccess =
                  providerSettingsState.status === "ready"
                    ? resolveEntitledAccountProviderAccess(providerSettingsState.view, provider)
                    : null;
                if (!accountAccess) return undefined;
                return readHighspeedRegularTpsFromHealth({
                  usageStatsService,
                  preferredProviderId: provider,
                  accountAccess: accountAccess.access,
                  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                });
              },
              elapsedMs: Date.now() - sendStartedAt,
              onError: (error) =>
                logger.warn(
                  "[highspeed] failed to read regular Decode TPS; hiding time-saved this turn",
                  {
                    error: error instanceof Error ? error.message : String(error),
                    provider,
                    taskId,
                  },
                ),
              onTimeout: (budgetMs) =>
                logger.info(
                  "[highspeed] regular Decode TPS missed the send budget; skipping regularTps this turn",
                  {
                    budgetMs,
                    provider,
                    taskId,
                  },
                ),
            });
            const acceleratedResult: HighspeedPrepareTurnResult = regularTps
              ? { ...result, card: { ...result.card, regularTps } }
              : result;
            const cardId = acceleratedResult.card.cardId;
            // Root cause: SessionPane is reused across Tasks; during the pre-send config barrier, plan recommendation, session creation, and
            // prepare/TPS awaits the user can switch Tasks. Writing card state then paints the old Task's card
            // onto the new Task's composer and plays the activation. The origin used to be read at prepare entry, so a switch before prepare
            // already pointed at the new Task and the check died. Now the caller freezes it in the send's synchronous phase. Present only when the pane shows the card's Task,
            // or on draft first-send when the pane never left that draft (first-send session not yet bound back). The card still boosts this
            // send; only this pane's presentation is skipped -- returning to the Task presents it via snapshot restore.
            const paneSessionId = sessionIdRef.current;
            const paneShowsSendTarget =
              paneSessionId === taskId ||
              (origin.sessionId === null &&
                paneSessionId === null &&
                paneBindingRef.current.generation === origin.paneBinding &&
                readGroupedDraftId() === origin.draftId);
            if (!paneShowsSendTarget) {
              return acceleratedResult;
            }
            // Root cause: the restore path and fresh draws share one card render path, so triggering activation on card-visible
            // replays it when switching back to the Task; prepare reusing a card also returns accelerated. Register only a card this pane presents for the first time.
            if (presentedHighspeedCardIdRef.current !== cardId) {
              presentedHighspeedCardIdRef.current = cardId;
              setHighspeedActivationCardId(cardId);
            }
            setActiveHighspeedCard(acceleratedResult.card);
            return acceleratedResult;
          } else if (
            !result.card ||
            result.card.taskId !== taskId ||
            result.card.expiresAt <= Date.now()
          ) {
            setActiveHighspeedCard((current) => (current?.taskId === taskId ? null : current));
          }
          return result;
        } catch (error) {
          logger.warn("[highspeed] card draw failed; sending on the regular model this turn", {
            error: error instanceof Error ? error.message : String(error),
            taskId,
          });
          return null;
        }
      },
    [
      draftConfigRef,
      highspeedCardService,
      readGroupedDraftId,
      resolveInitialDraftConfig,
      usageStatsService,
    ],
  );

  const dispatchSendTextAfterConfig = useCallback(
    async (
      text: string,
      options: ConversationComposerSendOptions | undefined,
      createSourceAtSend: SessionCreateSource,
      highspeedOriginAtSend: HighspeedPaneOrigin,
      taskGroupIdAtSend?: string | null,
    ) => {
      let onAcceptedSelection: (() => void) | undefined;
      const prepareHighspeedTurn = prepareHighspeedTurnFrom(highspeedOriginAtSend);
      const dispatchSubmissionCommand = async (...args: Parameters<typeof dispatchCommand>) => {
        args[9] = createSourceAtSend;
        args[11] = taskGroupIdAtSend;
        args[12] = options?.submittedDraftText ?? text;
        if (args[0] === "sendText") args[1] = { ...args[1], genUiContext: [] };
        if (
          args[0] === "sendText" &&
          args[2] &&
          baseWorkspaceServices.genUiService &&
          typeof args[1]?.text === "string"
        ) {
          try {
            const context = selectGenUiModelContext(
              await baseWorkspaceServices.genUiService.listState({
                workspacePath,
                workspaceIdentity,
                sessionId: args[2],
              }),
            );
            // Pane state used to leak into text, so queue outlets leaked trailing blocks; body and snapshot now travel in one command but as separate fields.
            args[1] = { ...args[1], genUiContext: context };
          } catch {
            // State is auxiliary context; a read failure must not block the existing CommandInbox input path.
            logger.warn("[gen-ui] Widget context unavailable");
          }
        }
        const ack = await dispatchCommand(...args);
        // Write back the recommended choice at the original accepted boundary, before the new session draft handoff; failures never change user intent.
        if (ack.status === "accepted" && submissionConfigFromCommand(args[0], args[1]))
          onAcceptedSelection?.();
        return ack;
      };
      // Frozen before the barrier; while waiting for config/attachments, never re-read the Composer or Session.
      let submission = options?.submission ?? null;
      const heldQueueDisposition = options?.heldQueueDisposition;
      const expectedHeldQueueItemIds = options?.expectedHeldQueueItemIds;
      const readyAttachments = options?.attachments ?? [];
      const sharedContextRefs = options?.sharedContextRefs;
      const contextAttachmentCount = options?.contextAttachmentCount ?? 0;
      const slashCommand = parseV4VisibleSlashCommand(text, readyAttachments, {
        contextAttachmentCount,
      });

      if (!draftProjectReady || !(await ensureDraftModelReadyForSend())) {
        return "blocked" as const;
      }

      const selectionSideSlashCommand =
        sessionId &&
        appSlashCommands?.some((command) => command.value === "side" || command.value === "btw")
          ? parseSelectionSideSlashCommand(text, readyAttachments, {
              contextAttachmentCount,
              enabledCommandNames: availableSelectionSideSlashCommandNames,
            })
          : null;
      if (sessionId && selectionSideSlashCommand) {
        const created = await handleOpenSelectionSideConversationWithPrompt(
          selectionSideSlashCommand.text,
          options?.telemetrySeed,
        );
        return created ? ("sent" as const) : ("blocked" as const);
      }
      if (
        submission?.planEnabled &&
        slashCommand !== null &&
        (slashCommand.kind === "sendGoalCommand" ||
          slashCommand.kind === "resumeGoal" ||
          slashCommand.kind === "emptyGoal" ||
          slashCommand.kind === "unsupportedGoal")
      ) {
        // Plan mode cannot create, update, or resume goals. Reject before draft promotion/command dispatch,
        // or the composer assumes success and clears input even when the CLI later rejects.
        toast(intl.formatMessage({ id: "chat.goal.planModeBlocked" }));
        return "blocked" as const;
      }
      if (!submission) {
        logger.warn("[v4-pane] Submission missing model or mode config");
        return "blocked" as const;
      }
      const currentRoutingMode = snapshotRef.current?.inputRouting.mode;
      if (
        currentRoutingMode === "choice" &&
        !heldQueueDisposition &&
        (slashCommand === null || slashCommand.kind === "sendGoalCommand")
      ) {
        // The UI choice applies only to plain input and /goal <new goal>; /compact appends to the paused queue directly,
        // and control commands like resumeGoal must not be intercepted by the send-confirmation dialog.
        return "confirmationRequired" as const;
      }
      // Slash commands win: a live session consumes directly; a draft first-send /goal reuses the very prewarm session.
      if (slashCommand === null || slashCommand.kind === "sendGoalCommand") {
        const original = submission.modelSelection;
        const chosen = await recommendStartPlan(original);
        if (!chosen) return "blocked" as const;
        if (chosen !== original) {
          onAcceptedSelection = captureAcceptedModelSelection(chosen, original);
          submission = { ...submission, modelSelection: chosen };
        }
      }
      // A worktree draft's first send is orchestrated by the Host: create the worktree, then create the session under the project workspace and send the first message
      // (docs/git/worktree.md 8.1). This side only hands over the command; progress and result come from the Host's creation record.
      const draftWorktree =
        sessionId === null
          ? useZCodeSessionStore.getState().getWorkspaceState(workspacePath, workspaceIdentity)
              .draftWorktree
          : null;
      if (draftWorktree) {
        const service = baseWorkspaceServices.managedWorktreeService;
        const projectId = useZCodeSessionStore
          .getState()
          .getWorkspaceState(workspacePath, workspaceIdentity).draftProjectId;
        if (!service || !projectId) return "blocked" as const;
        if (slashCommand !== null) {
          toast(intl.formatMessage({ id: "git.managedWorktree.error.slash-unsupported" }));
          return "blocked" as const;
        }
        const envelope = createCommandEnvelope({
          type: "createSession",
          sessionId: null,
          payload: {
            workspaceId: workspaceKey,
            firstInput: {
              text,
              ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {}),
              modelSelection: submission.modelSelection,
              mode: submission.mode,
              planEnabled: submission.planEnabled,
            },
          } as never,
        });
        const started = await service.startNewTask({
          workspacePath,
          projectId,
          ref: draftWorktree.ref,
          envelope,
        });
        if (!started.ok) {
          toast(formatManagedWorktreeError(intl, started.error.code));
          return "blocked" as const;
        }
        onAcceptedSelection?.();
        viewWorktreeCreation(workspacePath, started.creationId, workspaceIdentity);
        return "sent" as const;
      }
      const prewarmTargetBeforeSend =
        sessionId === null ? prewarmBindingRef.current?.sessionId : null;
      if (prewarmTargetBeforeSend) {
        // The barrier only guarantees already-queued commands finish; if the prewarm session/snapshot was not
        // ready at click time the command had no target. Re-sync the draft's authoritative config once more before binding the
        // prewarm session the first send settles on; UI values and runtime values must not diverge.
        await ensureDraftPrewarmConfigBeforeSendRef.current(prewarmTargetBeforeSend);
      }
      // Slash commands win: an existing session consumes directly; a draft first-send /goal creates the empty session first, then sends.
      // With attachments or webpage-element context, do not consume as a native v4 command (compact/goal have no attachment semantics) -- send via sendText.
      if (sessionId && slashCommand) {
        const consumed = await dispatchSlashCommand(
          slashCommand,
          sessionId,
          snapshotRef.current?.revision,
          heldQueueDisposition,
          expectedHeldQueueItemIds,
          submission,
        );
        if (consumed === "confirmationRequired") return consumed;
        if (consumed) {
          onAcceptedSelection?.();
          return;
        }
      }
      const draftSlashCommand =
        slashCommand?.kind === "sendGoalCommand" ||
        slashCommand?.kind === "resumeGoal" ||
        slashCommand?.kind === "emptyGoal" ||
        slashCommand?.kind === "unsupportedGoal"
          ? slashCommand
          : null;
      if (!sessionId && draftSlashCommand) {
        if (
          draftSlashCommand.kind === "emptyGoal" ||
          draftSlashCommand.kind === "unsupportedGoal"
        ) {
          await dispatchSlashCommand(
            draftSlashCommand,
            prewarmBindingRef.current?.sessionId ?? "__draft__",
            undefined,
            heldQueueDisposition,
            expectedHeldQueueItemIds,
            submission,
          );
          return;
        }
      }
      // Root cause: a null binding during first send used to read as no-prewarm, bypassing the owner and creating a second session.
      // Text, attachments/context, and the goal all await the same creation task; on creation failure or a generation change the draft is kept as-is.
      const draftBinding = sessionId === null ? await waitForDraftSession() : null;
      if (draftBinding) {
        await ensureDraftPrewarmConfigBeforeSendRef.current(draftBinding.sessionId);
        if (!draftBinding.beginPromotion()) throw new Error("draft session switched; compose and resend");
      }
      const targetSessionId = sessionId ?? draftBinding!.sessionId;
      if (draftBinding && draftSlashCommand) {
        const consumed = await dispatchSlashCommand(
          draftSlashCommand,
          targetSessionId,
          0,
          heldQueueDisposition,
          expectedHeldQueueItemIds,
          submission,
          (messageId) => reportDraftCreated(targetSessionId, createSourceAtSend, messageId),
        );
        if (consumed === "confirmationRequired") return consumed;
        if (consumed) {
          draftBinding.promote();
          await handleDraftSessionCreated(
            targetSessionId,
            createSourceAtSend,
            undefined,
            taskGroupIdAtSend,
          );
          return;
        }
      }
      // A failure or transport error after the admission write does not prove the CLI skipped
      // execution; keep the original binding's pending lifecycle, let the Composer keep the input,
      // and never auto-resend on another session/command.
      // Attachment refs settled in the composer pre-upload state machine.
      const highspeed = await prepareHighspeedSendContext(
        targetSessionId,
        prepareHighspeedTurn,
        submission.modelSelection,
      );
      const ack = await dispatchSubmissionCommand(
        "sendText",
        {
          text,
          ...submission,
          ...(options?.requestedDelivery ? { requestedDelivery: options.requestedDelivery } : {}),
          conversationQuotes: options?.conversationQuotes,
          ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {}),
          ...(sessionId && options?.requestedDelivery
            ? {
                // Root cause: send-now used to project the QueueItem first and then waited for a second
                // sendQueuedNow, leaking the queue's intermediate state and delaying the composer clear. The CLI's atomic
                // stop + start does both; the accepted ACK is the composer-clear boundary.
                requestedDelivery: options.requestedDelivery,
              }
            : {}),
          ...(heldQueueDisposition ? { heldQueueDisposition } : {}),
          ...(expectedHeldQueueItemIds ? { expectedHeldQueueItemIds } : {}),
          ...(sharedContextRefs?.length ? { context_refs: sharedContextRefs } : {}),
          ...(options?.source ? { source: options.source } : {}),
          ...highspeed.override,
        },
        targetSessionId,
        undefined,
        undefined,
        options?.telemetrySeed,
        highspeed.acceleratedCard,
        options?.onCommandCreated
          ? (envelope) => {
              if (envelope.type === "sendText") options.onCommandCreated?.(envelope.commandId);
            }
          : undefined,
        undefined,
        undefined,
        // Recent records the pre-boost Composer choice, not the overwritten payload Selection.
        submission,
      );
      if (ack.reasonCode === "guard.heldQueueConfirmationStale") {
        return "confirmationRequired" as const;
      }
      if (ack.status !== "accepted") {
        if (
          ack.reasonCode === "modelUnavailable" &&
          highspeed.acceleratedCard &&
          highspeed.override.modelExecution?.selectionFallback
        ) {
          // Root cause: with both Highspeed and the fallback model unavailable, admission rejection was
          // handled as a plain send error -- the Composer kept the input, but the card still locked model
          // selection with an unactionable error. Invalidate the very card the service holds and return
          // blocked so the Composer's submission transaction restores body and attachments.
          setSendSubmissionError(null);
          invalidateActiveHighspeedCard(
            highspeed.acceleratedCard.cardId,
            `admission:${ack.commandId}:${highspeed.acceleratedCard.cardId}`,
          );
          return "blocked" as const;
        }
        throw new Error(ack.reasonCode ?? "sendText rejected");
      }
      if (draftBinding) {
        // The merged plain first-send dropped commandId; count only at the accepted boundary so empty prewarm creations never count twice.
        draftBinding.promote();
        await handleDraftSessionCreated(
          targetSessionId,
          createSourceAtSend,
          ack.commandId,
          taskGroupIdAtSend,
        );
      } else if (heldQueueDisposition === "clearQueueAndSend") {
        settleCurrentQueueInputs(targetSessionId);
      }
    },
    [
      dispatchCommand,
      recommendStartPlan,
      baseWorkspaceServices,
      captureAcceptedModelSelection,
      dispatchSlashCommand,
      draftProjectReady,
      ensureDraftModelReadyForSend,
      availableSelectionSideSlashCommandNames,
      appSlashCommands,
      handleDraftSessionCreated,
      reportDraftCreated,
      handleOpenSelectionSideConversationWithPrompt,
      invalidateActiveHighspeedCard,
      intl,
      prepareHighspeedTurnFrom,
      resolveInitialDraftConfig,
      createSubmissionFromComposer,
      sessionId,
      settleCurrentQueueInputs,
      waitForDraftSession,
    ],
  );

  const dispatchSendText = useCallback(
    (text: string, options?: ConversationComposerSendOptions) => {
      const createSource = useZCodeSessionStore
        .getState()
        .getWorkspaceState(workspacePath, workspaceIdentity).draftCreateSource;
      const submissionOptions = {
        ...options,
        submission:
          options?.submission === undefined ? createSubmissionFromComposer() : options.submission,
      };
      // Freeze the Highspeed send origin before the config barrier; the user can switch Tasks during the barrier and later awaits.
      const highspeedOrigin = captureHighspeedPaneOrigin();
      const taskGroupId =
        sessionId === null
          ? useZCodeSessionStore.getState().getWorkspaceState(workspacePath, workspaceIdentity)
              .draftTaskGroupId
          : undefined;
      // followupMode still syncs via Session CAS; model and mode are encapsulated in the
      // Submission, no longer relying on cross-command ordering (config first, sendText after).
      return configCommandBarrier.enqueue(async () => {
        try {
          return await dispatchSendTextAfterConfig(
            text,
            submissionOptions,
            createSource,
            highspeedOrigin,
            taskGroupId,
          );
        } catch (error) {
          if (sessionId === null && isProviderNotReadyError(error)) {
            // The registry can still die between the UI precheck and Host getClient. Collapse a hit race into the
            // same normal waiting state -- no error send path, no composer wipe.
            markDraftProviderNotReady();
            return "blocked" as const;
          }
          throw error;
        }
      });
    },
    [
      captureHighspeedPaneOrigin,
      configCommandBarrier,
      createSubmissionFromComposer,
      dispatchSendTextAfterConfig,
      markDraftProviderNotReady,
      sessionId,
      workspacePath,
      workspaceIdentity,
    ],
  );

  const focusTimelineToLatest = useCallback(() => {
    timelineScrollToBottomRef.current?.();
  }, []);

  const sendComposerText = useCallback(
    async (
      text: string,
      options?: ConversationComposerSendOptions,
    ): Promise<ConversationComposerSendResult> => {
      // Freeze this send's admission expectation first: by the time the command ACK lands the projection may already be running,
      // and the updated enqueue mode must not be used to infer whether the just-sent prompt meant to send immediately.
      const shouldFocusLatest = shouldFocusTimelineAfterComposerSend({
        draftMode: sessionId === null,
        inputRoutingMode: snapshotRef.current?.inputRouting.mode ?? null,
        heldQueueDisposition: options?.heldQueueDisposition,
      });
      try {
        const sendResult = await dispatchSendText(text, options);
        if (sendResult === "blocked" || sendResult === "confirmationRequired") {
          return sendResult;
        }
        setSendSubmissionError(null);
        if (shouldFocusLatest) {
          focusTimelineToLatest();
        }
        return "sent";
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const runtimeModelUnavailable = detail.includes("provider.notInRegistry");
        // A pre-first-send switchModelConfig failure only throws back into the Composer; to preserve the draft it
        // only logs -- no snapshot.control.lastError -- so to the user the click simply does nothing.
        // Surface pre-admission failures as a pane-local error banner without touching desktop continuous or
        // web-remote replayable send/resume semantics; the Composer keeps the draft as before.
        setSendSubmissionError({
          code:
            getRemoteConnectionFailureCode(error) ??
            (runtimeModelUnavailable ? "ZCODE_RUNTIME_MODEL_UNAVAILABLE" : "SEND_FAILED"),
          message: runtimeModelUnavailable
            ? detail
            : intl.formatMessage({ id: "chat.error.sendFailed" }),
          detail,
          ...(sessionId ? { taskId: sessionId } : {}),
        });
        throw error;
      }
    },
    [dispatchSendText, focusTimelineToLatest, intl, sessionId],
  );

  const handleComposerDraftStateChange = useCallback(
    (state: { hasContent: boolean; busy: boolean }) => {
      composerDraftStateRef.current = state;
    },
    [],
  );
  const handleComposerTextChange = useCallback((text: string) => {
    composerTextRef.current = text;
  }, []);
  const handleHighspeedActivationApplied = useCallback((cardId: string) => {
    // Consume by cardId: a late old-card callback must not clear the new card's activation request.
    setHighspeedActivationCardId((current) => (current === cardId ? null : current));
  }, []);

  const handleFork = useCallback(
    (target: ConversationRowTarget) => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) return;
      // forkAssistant is a CAS command: baseRevision comes from the current projection revision.
      void dispatchCommand(
        "forkAssistant",
        { target },
        sessionId,
        current.revision,
        current.logEpoch,
      ).then(
        (ack) => {
          if (ack.status !== "accepted" && ack.status !== "duplicate") {
            // A failed ACK is still a normal RPC return; a dev-only log would make production look
            // like the click did nothing.
            logger.lifecycle.warn("[v4-pane] fork rejected", {
              sessionId,
              status: ack.status,
              reasonCode: ack.reasonCode,
            });
            toast(intl.formatMessage({ id: "chat.message.fork.failed" }));
            return;
          }
          if (ack.result?.type === "forkAssistant") {
            // Switch in place to the child session (same selection path as creating a session).
            onSessionCreated?.(ack.result.sessionId);
          }
        },
        (error: unknown) => {
          logger.lifecycle.warn("[v4-pane] fork request failed", { sessionId, error });
          toast(intl.formatMessage({ id: "chat.message.fork.failed" }));
        },
      );
    },
    [dispatchCommand, intl, onSessionCreated, sessionId],
  );
  const handleForkToWorktree = useCallback(
    (target: ConversationRowTarget) => {
      const current = snapshotRef.current;
      const service = baseWorkspaceServices.managedWorktreeService;
      if (!sessionId || current === null || !service) return;
      // Same CAS semantics as the in-place fork; the Host creates the worktree, reserves the child task, injects targetCwd, then forwards to the project CLI.
      const envelope = createCommandEnvelope({
        type: "forkAssistant",
        sessionId,
        payload: { target } as never,
        baseRevision: current.revision,
        ...(current.logEpoch ? { baseLogEpoch: current.logEpoch } : {}),
      });
      void service.forkToWorktree({ workspacePath, envelope }).then(
        (result) => {
          if (!result.ok) {
            toast(formatManagedWorktreeError(intl, result.error.code));
            return;
          }
          // The primary pane switches to the creation record; once the child task starts, the Shell's settlement handles opening it (3.6).
          viewWorktreeCreation(workspacePath, result.creationId, workspaceIdentity);
        },
        (error: unknown) => {
          logger.warn("[v4-pane] fork to worktree failed", { error });
          toast(formatManagedWorktreeError(intl, error));
        },
      );
    },
    [
      baseWorkspaceServices.managedWorktreeService,
      intl,
      sessionId,
      viewWorktreeCreation,
      workspaceIdentity,
      workspacePath,
    ],
  );

  const handleEdit = useCallback(
    async (
      target: ConversationRowTarget,
      newText: string,
      attachments?: readonly AttachmentRef[],
      workspaceMode: "preserve" | "rewind" = "preserve",
      conversationQuotes?: import("@zcode/shared").ConversationSelectionText[],
      submission?: ComposerSubmissionConfig | null,
      // Carried only by the composer's real user submission; the automatic resend after a config-read failure never counts into the edit funnel.
      telemetrySeed?: ConversationPromptTelemetrySeed,
    ) => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) return false;
      if (
        !newText.trim() &&
        (!attachments || attachments.length === 0) &&
        !conversationQuotes?.length
      ) {
        logger.warn("[v4-pane] edit skipped: inline edit empty and no attachments");
        return false;
      }
      const highspeed = await prepareHighspeedSendContext(
        sessionId,
        prepareHighspeedTurnFrom(captureHighspeedPaneOrigin()),
      );
      const latest = snapshotRef.current;
      if (!latest || latest.sessionId !== sessionId) {
        logger.warn("[v4-pane] edit skipped: session switched during Highspeed prepare");
        return false;
      }
      // Must be captured before dispatch: by ACK time the edited turn is already trimmed from the row window.
      const rewindTarget = telemetrySeed
        ? resolveConversationRewindTarget(latest.rows.window, target.rowId)
        : null;
      let editCommandId: string | null = null;
      const ack = await dispatchCommand(
        "editUserQuery",
        {
          target,
          newText,
          workspaceMode,
          conversationQuotes,
          // Omitting editUserQuery attachments keeps the canonical originals; only an
          // explicit [] lets the CLI tell user-deleted-all from caller-left-attachments-alone.
          ...(attachments ? { attachments: [...attachments] } : {}),
          // Composer edit mode reuses the plain-send toolbar: this rerun uses the model/mode/Plan frozen at edit start.
          ...(submission
            ? {
                modelSelection: submission.modelSelection,
                mode: submission.mode,
                planEnabled: submission.planEnabled,
              }
            : {}),
          ...highspeed.override,
        },
        sessionId,
        latest.revision,
        latest.logEpoch,
        // Root cause: edit resends used to carry no seed, leaving the turn without send_btn/completion/agent_step.
        // localTtft keeps its original scope and stays out of edit turns.
        telemetrySeed && {
          ...telemetrySeed,
          localTtft: undefined,
          extraDetail: { ...telemetrySeed.extraDetail, send_type: "edit" },
        },
        highspeed.acceleratedCard,
        (envelope) => {
          editCommandId = envelope.commandId;
        },
      );
      if (platform && rewindTarget && editCommandId) {
        void reportAppTelemetryEvent(
          platform,
          buildConversationRewindTelemetryEvent({
            action: "edit_resend",
            sessionId,
            commandId: editCommandId,
            target: rewindTarget,
            workspaceMode,
            ack,
          }),
          "SessionPane",
        );
      }
      if (ack.status !== "accepted" && ack.status !== "duplicate") {
        logger.warn(`[v4-pane] edit rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
        return false;
      }
      // The fork ACK exists only for legacy protocol decode; the new edit never navigates to the child. blocked is handled by the inline conflict dialog.
      return ack;
    },
    [captureHighspeedPaneOrigin, dispatchCommand, platform, prepareHighspeedTurnFrom, sessionId],
  );

  const readComposerDraftConfig = useMemo(
    () => createDraftConfigReader(draftConfigRef),
    [draftConfigRef],
  );
  const dispatchComposerEditCommand = useCallback(
    (
      type: "lockQueueItemEdit" | "releaseQueueItemEdit",
      payload: Record<string, unknown>,
      targetSessionId: string,
    ) => dispatchCommand(type, payload, targetSessionId),
    [dispatchCommand],
  );
  const composerEdit = useComposerEditMode({
    sessionId,
    workspacePath,
    workspaceIdentity,
    workspaceKey,
    remoteSessionId: remoteSessionId ?? undefined,
    snapshot,
    snapshotRef,
    composerDraftStateRef,
    composerTextRef,
    readCurrentDraftConfig: readComposerDraftConfig,
    readAttachment: runtimeReady ? attachmentRead : undefined,
    dispatchCommand: dispatchComposerEditCommand,
    intl,
  });
  const composerEditInvalidReasonRef = useRef(composerEdit.invalidReason);
  composerEditInvalidReasonRef.current = composerEdit.invalidReason;
  const { finishEdit: finishComposerEdit, editorId: composerEditorId } = composerEdit;
  const readQueueItems = useCallback(
    () => (snapshotRef.current?.sessionId === sessionId ? snapshotRef.current.queue.items : null),
    [sessionId],
  );
  const promptApplyEditConfigToQueue = useQueueConfigApplyPrompt({
    sessionId,
    readQueueItems,
    dispatchCommand,
  });

  /**
   * Composer edit-mode send routing (docs/ui/composer-edit-mode.md): the send button and Enter are unchanged,
   * only the submission is re-targeted to editUserQuery / editQueueItem. blocked returns keep the composer's edited content.
   */
  const submitComposerEdit = useCallback(
    async (
      editSession: ComposerEditSession,
      text: string,
      options?: ConversationComposerSendOptions,
    ): Promise<ConversationComposerSendResult> => {
      const workspaceMode = composerEditWorkspaceModeRef.current;
      composerEditWorkspaceModeRef.current = "preserve";
      const current = snapshotRef.current;
      if (!sessionId || current === null) return "blocked";
      const submission =
        options?.submission === undefined ? createSubmissionFromComposer() : options.submission;
      // The composer displays the full attachment list: submit it explicitly, where [] means the user removed every attachment.
      const attachments = options?.attachments ?? [];
      const editKey = composerEditSessionKey(workspaceKey, sessionId);
      if (editSession.target.kind === "userQuery") {
        const result = await handleEdit(
          { rowId: editSession.target.rowId, entityId: editSession.target.entityId },
          text,
          attachments,
          workspaceMode,
          // Omitting quotes lets the CLI fall back to the original message's quotes; edit mode shows the full list, so it must be submitted explicitly.
          options?.conversationQuotes ?? [],
          submission,
          options?.telemetrySeed,
        );
        if (result === false) {
          toast(intl.formatMessage({ id: "chat.composerEdit.saveFailed" }));
          return "blocked";
        }
        if (
          result.result?.type === "editUserQuery" &&
          result.result.disposition === "blocked" &&
          result.result.preview
        ) {
          // Conversation+file rewind hitting a file conflict: stay in edit mode and let the conflict dialog decide whether only the conversation resets.
          useComposerEditStore
            .getState()
            .update(editKey, { conflictPreview: result.result.preview });
          return "blocked";
        }
        // Edit mode exits via onSubmissionSettled once the composer settles (attachment adopt).
        focusTimelineToLatest();
        if (submission) promptApplyEditConfigToQueue(submission);
        return "sent";
      }
      const kindMismatch = composerEditQueueKindMismatch(editSession.inputKind, text);
      if (kindMismatch) {
        toast(intl.formatMessage({ id: `chat.composerEdit.kindMismatch.${kindMismatch}` }));
        return "blocked";
      }
      const ack = await dispatchCommand(
        "editQueueItem",
        {
          queueItemId: editSession.target.queueItemId,
          newText: text,
          editorId: composerEditorId,
          attachments: [...attachments],
          // The composer shows the full conversation-quote list: submit explicitly, where [] means the user removed them all.
          conversationQuotes: options?.conversationQuotes ?? [],
          ...(submission
            ? {
                modelSelection: submission.modelSelection,
                mode: submission.mode,
                planEnabled: submission.planEnabled,
              }
            : {}),
        },
        // Root cause: baseRevision used to ride the CAS; a running turn keeps incrementing revision, so a staleRevision
        // rejection left edit mode stuck (reproduced by the goal-queue E2E running concurrently). Concurrency protection moved to the CLI's edit lock.
        sessionId,
      );
      if (ack.status === "accepted" || ack.status === "duplicate") {
        if (submission) promptApplyEditConfigToQueue(submission, editSession.target.queueItemId);
        return "sent";
      }
      logger.warn(`[v4-pane] editQueueItem rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
      // noop/lockLost let the projection drive the status bar into the invalid state; other failures prompt a retry and always keep the edited content.
      if (ack.status !== "noop" && ack.reasonCode !== "guard.queueEditLockLost") {
        toast(intl.formatMessage({ id: "chat.composerEdit.saveFailed" }));
      }
      return "blocked";
    },
    [
      composerEditorId,
      createSubmissionFromComposer,
      dispatchCommand,
      focusTimelineToLatest,
      handleEdit,
      intl,
      promptApplyEditConfigToQueue,
      sessionId,
      workspaceKey,
    ],
  );

  const handleSendText = useCallback(
    async (
      text: string,
      options?: ConversationComposerSendOptions,
    ): Promise<ConversationComposerSendResult> => {
      const editSession = sessionId
        ? getComposerEditSession(composerEditSessionKey(workspaceKey, sessionId))
        : undefined;
      if (editSession && composerEditInvalidReasonRef.current === null) {
        return submitComposerEdit(editSession, text, options);
      }
      // A send from the invalid state is a plain new message; after settlement onSubmissionSettled exits edit mode and restores the original draft the same way.
      return sendComposerText(text, options);
    },
    [sendComposerText, sessionId, submitComposerEdit, workspaceKey],
  );
  const handleComposerSubmissionSettled = useCallback(
    (scopeId: string) => {
      if (!sessionId) return;
      const editSession = getComposerEditSession(composerEditSessionKey(workspaceKey, sessionId));
      // Ends only the edit this submission belongs to; if the edit target switched mid-flight, the newer edit mode stays.
      if (editSession?.scopeId !== scopeId) return;
      // Successful submission: returning to the original draft keeps the edit-time model and mode (docs/ui/composer-edit-mode.md).
      keepEditConfigOnExit(scopeId);
      finishComposerEdit();
    },
    [finishComposerEdit, keepEditConfigOnExit, sessionId, workspaceKey],
  );
  // The only assignment site of the ref above (see the handleSendWorkflowSaveRequest note).
  sendTextRef.current = handleSendText;

  const handleComposerEditRewindWorkspace = useCallback(() => {
    composerEditWorkspaceModeRef.current = "rewind";
    setComposerEditSubmitRequest((request) => request + 1);
  }, []);
  const handleComposerEditConflictConversationOnly = useCallback(() => {
    if (sessionId) {
      useComposerEditStore
        .getState()
        .update(composerEditSessionKey(workspaceKey, sessionId), { conflictPreview: undefined });
    }
    composerEditWorkspaceModeRef.current = "preserve";
    setComposerEditSubmitRequest((request) => request + 1);
  }, [sessionId, workspaceKey]);
  const handleComposerEditConflictOpenChange = useCallback(
    (open: boolean) => {
      if (open || !sessionId) return;
      useComposerEditStore
        .getState()
        .update(composerEditSessionKey(workspaceKey, sessionId), { conflictPreview: undefined });
    },
    [sessionId, workspaceKey],
  );

  const dispatchRetryTurn = useCallback(
    async (target: ConversationRowTarget): Promise<CommandAck> => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) {
        throw new Error("retryTurn missing the current session projection");
      }
      // retryTurn is a CAS command: baseRevision comes from the current projection revision.
      return dispatchCommand(
        "retryTurn",
        { target },
        sessionId,
        current.revision,
        current.logEpoch,
      );
    },
    [dispatchCommand, sessionId],
  );

  const handleRetry = useCallback(
    (target: ConversationRowTarget) => {
      void dispatchRetryTurn(target)
        .then((ack) => {
          if (ack.status !== "accepted") {
            logger.warn(`[v4-pane] retry rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
          }
        })
        .catch((error: unknown) => {
          logger.warn("[v4-pane] retry submit failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        });
    },
    [dispatchRetryTurn],
  );

  const handleAssistantFeedback = useCallback(
    async (
      target: ConversationRowTarget,
      feedback: "like" | "dislike" | null,
    ): Promise<boolean> => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) return false;
      const ack = await dispatchCommand(
        "setAssistantFeedback",
        { target, feedback },
        sessionId,
        current.revision,
        current.logEpoch,
      );
      const accepted = ack.status === "accepted" || ack.status === "duplicate";
      if (!accepted) {
        logger.warn(`[v4-pane] assistant feedback rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
      }
      return accepted;
    },
    [dispatchCommand, sessionId],
  );

  const handleDeleteQueueItem = useCallback(
    (queueItemId: string) => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) return;
      const sourceCommandId = current.queue.items.find(
        (item) => item.queueItemId === queueItemId,
      )?.sourceCommandId;
      void dispatchCommand("deleteQueueItem", { queueItemId }, sessionId, current.revision).then(
        (ack) => {
          if (ack.status !== "accepted" && ack.status !== "noop") {
            logger.warn(
              `[v4-pane] deleteQueueItem rejected: ${ack.status} ${ack.reasonCode ?? ""}`,
            );
            return;
          }
          if (sourceCommandId) pendingCommandRegistry.settle(sessionId, sourceCommandId);
        },
      );
    },
    [dispatchCommand, sessionId],
  );

  const handleSendQueuedNow = useCallback(
    (queueItemId: string) => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) return;
      // An explicit send-now click is visually identical to jump-to-bottom; the command's
      // reserve/stop/promote lifecycle stays CLI-owned -- keep scroll state out of the protocol.
      focusTimelineToLatest();
      const highspeedOrigin = captureHighspeedPaneOrigin();
      void (async () => {
        const queueItem = current.queue.items.find((item) => item.queueItemId === queueItemId);
        let highspeedOverride: HighspeedSendContext["override"] = {};
        if (queueItem?.highspeed && queueItem.highspeed.expiresAt > Date.now()) {
          const refreshed = await prepareHighspeedSendContext(
            sessionId,
            prepareHighspeedTurnFrom(highspeedOrigin),
            queueItem.modelSelection,
          );
          // Cause: the CLI's staged runtime can go missing across async boundaries; on manual promotion supply the same card's
          // new runtime. If the service returns a different card, never silently rebind the original queue intent to it.
          if (refreshed.acceleratedCard?.cardId === queueItem.highspeed.cardId) {
            highspeedOverride = refreshed.override;
          }
        }
        const latest = snapshotRef.current;
        const latestQueueItem = latest?.queue.items.find(
          (item) => item.queueItemId === queueItemId,
        );
        if (!latest || latest.sessionId !== sessionId || !latestQueueItem) {
          logger.warn(
            "[v4-pane] sendQueuedNow skipped: queue state changed during Highspeed prepare",
            {
              queueItemId,
            },
          );
          return null;
        }
        return dispatchCommand(
          "sendQueuedNow",
          { queueItemId, ...highspeedOverride },
          sessionId,
          latest.revision,
        );
      })().then((ack) => {
        if (!ack) return;
        if (ack.status !== "accepted" && ack.status !== "noop") {
          logger.warn(`[v4-pane] sendQueuedNow rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
        }
      });
    },
    [
      captureHighspeedPaneOrigin,
      dispatchCommand,
      focusTimelineToLatest,
      prepareHighspeedTurnFrom,
      sessionId,
    ],
  );

  const handleReorderQueueItem = useCallback(
    (queueItemId: string, beforeQueueItemId: string | null) => {
      const current = snapshotRef.current;
      if (!sessionId || current === null) return;
      void dispatchCommand(
        "reorderQueueItem",
        { queueItemId, beforeQueueItemId },
        sessionId,
        current.revision,
      ).then((ack) => {
        if (ack.status !== "accepted" && ack.status !== "noop") {
          logger.warn(`[v4-pane] reorderQueueItem rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
        }
      });
    },
    [dispatchCommand, sessionId],
  );

  const handleResumeQueue = useCallback(async () => {
    const current = snapshotRef.current;
    if (!sessionId || !current || current.queue.autoDrain || current.queue.items.length === 0) {
      return;
    }
    const ack = await dispatchCommand(
      "setAutoDrain",
      { autoDrain: true },
      sessionId,
      current.revision,
    );
    if (ack.status !== "accepted" && ack.status !== "noop") {
      logger.warn(`[v4-pane] resume paused queue rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
    }
  }, [dispatchCommand, sessionId]);

  // Stale retry for config-panel CAS commands. With model->reasoning->mode done back-to-back, the previous command's
  // revision bump may not have echoed locally yet, and the local revision reads stale to CAS.
  // The stale ack carries revisionAtDecision (the CLI's current revision); retrying with it converges (bounded to 3).
  // m5: target = the effective session (bound session or draft prewarm); the projection must share provenance with the target
  // (snapshot.sessionId check) so the revision is never taken from the wrong side of a prewarm switch.
  const dispatchConfigCas = useCallback(
    async (
      type: CommandType,
      payload: Record<string, unknown>,
      options?: { initialBaseRevision?: number; targetSessionId?: string },
    ): Promise<CommandAck | null> => {
      const targetSessionId =
        options?.targetSessionId ?? sessionId ?? prewarmBindingRef.current?.sessionId ?? null;
      const current = snapshotRef.current;
      if (!targetSessionId) {
        recordV4CommandAck({
          type: `ui:${type}`,
          status: "skipped",
          reasonCode: "no-session",
          at: Date.now(),
        });
        return null;
      }
      // When the draft prewarm session exists but its snapshot has not projected, the old logic skipped the config
      // CAS entirely and the first send inherited runtime build defaults. CAS already handles stale-revision
      // retry roundtrips, so starting from 0 without a snapshot still converges -- never treat not-projected as success.
      let baseRevision =
        options?.initialBaseRevision ??
        (current?.sessionId === targetSessionId ? current.revision : 0);
      let lastAck: CommandAck | null = null;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const ack = await dispatchCommand(type, payload, targetSessionId, baseRevision);
          lastAck = ack;
          if (ack.status === "stale") {
            baseRevision = ack.revisionAtDecision;
            continue;
          }
          if (ack.status !== "accepted" && ack.status !== "noop") {
            logger.warn(`[v4-pane] ${type} rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
          }
          return ack;
        }
        logger.warn(`[v4-pane] ${type} stale too many times; giving up retry`);
        return lastAck;
      } catch (error) {
        if (isProviderNotReadyError(error)) {
          // When the config CAS flattens a provider-readiness race into null, the first send rewrites it as
          // missing-ack and the draft page loses the model-setup guide. Deterministic start gates must propagate untouched.
          throw error;
        }
        // Production renderer logs are off; errors also go into the ack debug buffer so nothing vanishes silently.
        recordV4CommandAck({
          type: `ui:${type}`,
          status: "dispatch-error",
          reasonCode: String(error),
          at: Date.now(),
        });
        logger.warn(`[v4-pane] ${type} failed: ${String(error)}`);
        return null;
      }
    },
    [dispatchCommand, sessionId],
  );
  const ensureDraftPrewarmConfigBeforeSend = useCallback(
    async (targetSessionId: string) => {
      // followupMode remains a session behavior setting; model and mode belong to this Submission and ride with sendText
      // atomically -- never rewrite the shared Session via CAS pre-send.
      const desiredConfig = buildDraftCreateConfigPayload(
        draftConfigRef.current,
        appFollowupMode,
      ).config;
      if (!desiredConfig) return;
      const projectedConfig =
        snapshotRef.current?.sessionId === targetSessionId ? snapshotRef.current.config : null;

      const requireAcceptedConfigAck = (type: CommandType, ack: CommandAck | null) => {
        if (
          ack &&
          (ack.status === "accepted" || ack.status === "noop" || ack.status === "duplicate")
        ) {
          return;
        }
        throw new Error(
          `${type} did not converge before first send: ${ack?.status ?? "missing-ack"} ${ack?.reasonCode ?? ""}`,
        );
      };

      if (
        desiredConfig.followupMode &&
        desiredConfig.followupMode !== projectedConfig?.followupMode
      ) {
        const ack = await dispatchConfigCas(
          "setFollowupMode",
          { mode: desiredConfig.followupMode },
          { targetSessionId },
        );
        requireAcceptedConfigAck("setFollowupMode", ack);
      }
    },
    [appFollowupMode, dispatchConfigCas, draftConfigRef],
  );
  ensureDraftPrewarmConfigBeforeSendRef.current = ensureDraftPrewarmConfigBeforeSend;

  const followupModeSyncKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const targetSessionId = sessionId ?? prewarmSessionId;
    if (!targetSessionId || !appFollowupMode || snapshotRevision === null) return;
    if (snapshotSessionId !== targetSessionId) return;
    if (snapshotFollowupMode === appFollowupMode) {
      followupModeSyncKeyRef.current = `${targetSessionId}:${appFollowupMode}:synced`;
      return;
    }
    const syncKey = `${targetSessionId}:${appFollowupMode}:${snapshotRevision}`;
    if (followupModeSyncKeyRef.current === syncKey) return;
    followupModeSyncKeyRef.current = syncKey;
    // The user's source of truth for interaction behavior is the app settings page; the v4 projection's followupMode is just the
    // CLI/runtime sync result. Re-emit setting changes as the existing setFollowupMode command
    // so the composer does not grow a duplicate append-mode entry and fork upstream/downstream.
    void configCommandBarrier.enqueue(() =>
      dispatchConfigCas("setFollowupMode", { mode: appFollowupMode }),
    );
  }, [
    appFollowupMode,
    configCommandBarrier,
    dispatchConfigCas,
    prewarmSessionId,
    sessionId,
    snapshotFollowupMode,
    snapshotRevision,
    snapshotSessionId,
  ]);

  const modelSelectionFlightsRef = useRef(new Map<string, symbol>());
  const [, refreshModelSelectionPending] = useState(0);
  const modelSelectionOwnerKey = JSON.stringify([workspaceKey, sessionId]);
  const modelSelectionPending = modelSelectionFlightsRef.current.has(modelSelectionOwnerKey);
  const modelSelectionOwnerRef = useRef({
    key: modelSelectionOwnerKey,
    confirm: handleDraftSelectModel,
  });
  modelSelectionOwnerRef.current = { key: modelSelectionOwnerKey, confirm: handleDraftSelectModel };
  const handleSelectModel = useCallback(
    async (
      modelProvider: string,
      model: string,
      sourceModel: ModelSelectionSource | null,
      reasoningLevel?: string,
    ) => {
      const resolvedProvider =
        modelProvider || draftConfigRef.current.provider || sourceModel?.provider || "";
      // Root cause: the Highspeed model lock also intercepted same-model level changes, leaving the
      // control without a command. Only an explicit level update for the current model passes, still
      // through the config-ACK gate; Provider/Model switches stay locked.
      if (
        activeHighspeedCard &&
        (!reasoningLevel ||
          resolvedProvider !== draftConfigRef.current.provider ||
          model !== draftConfigRef.current.model)
      ) {
        toast(intl.formatMessage({ id: "chat.highspeed.modelLocked" }));
        return;
      }
      if (!sessionId) {
        handleDraftSelectModel(resolvedProvider, model, reasoningLevel);
        return;
      }
      if (modelSelectionFlightsRef.current.has(modelSelectionOwnerKey)) return;
      const targetSessionId = sessionId;
      const selection = reasoningLevel
        ? { providerId: resolvedProvider, modelId: model, options: { reasoningLevel } }
        : modelSelectionDisplayView
          ? completeNewModelSelection(modelSelectionDisplayView, {
              providerId: resolvedProvider,
              modelId: model,
            })
          : undefined;
      if (!selection?.options?.reasoningLevel) {
        toast(intl.formatMessage({ id: "chat.toolbar.connection.switchFailed" }));
        return;
      }
      // Root cause: a panel-shared pending flag blocked B; ownership is per session and request, and A's return keeps its own gate.
      const flight = Symbol();
      modelSelectionFlightsRef.current.set(modelSelectionOwnerKey, flight);
      refreshModelSelectionPending((value) => value + 1);
      try {
        // Root cause: changing only the Composer draft left the remote reading the old session. The config command shares its
        // ordering barrier with the send; the draft confirms only on success -- a UI-only change must never count as applied.
        const ack = await configCommandBarrier.enqueue(() =>
          dispatchConfigCas(
            "switchModelConfig",
            {
              provider: selection.providerId,
              model: selection.modelId,
              thought: selection.options!.reasoningLevel,
            },
            { targetSessionId },
          ),
        );
        if (ack?.status !== "accepted" && ack?.status !== "noop" && ack?.status !== "duplicate")
          throw new Error(`switchModelConfig: ${ack?.status ?? "missing-ack"}`);
        logger.debug("[v4-pane] session model config receipt", {
          targetSessionId,
          status: ack.status,
          currentOwner: modelSelectionOwnerRef.current.key === modelSelectionOwnerKey,
          thought: selection.options.reasoningLevel,
        });
        if (modelSelectionOwnerRef.current.key !== modelSelectionOwnerKey) return;
        // After returning to the original session, use the current draft entry; the old closure's pane scope is stale.
        modelSelectionOwnerRef.current.confirm(
          selection.providerId,
          selection.modelId,
          selection.options.reasoningLevel,
        );
        showModelChangeNotice(sourceModel, {
          provider: selection.providerId,
          model: selection.modelId,
        });
      } catch (error) {
        logger.warn("[v4-pane] session model switch failed; previous selection kept", {
          targetSessionId,
          error: String(error),
        });
        if (modelSelectionOwnerRef.current.key === modelSelectionOwnerKey)
          toast(intl.formatMessage({ id: "chat.toolbar.connection.switchFailed" }));
      } finally {
        // A stale receipt releases only its own request; it must never clear another session's pending.
        if (modelSelectionFlightsRef.current.get(modelSelectionOwnerKey) === flight) {
          modelSelectionFlightsRef.current.delete(modelSelectionOwnerKey);
          refreshModelSelectionPending((value) => value + 1);
        }
      }
    },
    [
      activeHighspeedCard,
      configCommandBarrier,
      dispatchConfigCas,
      draftConfigRef,
      handleDraftSelectModel,
      intl,
      modelSelectionDisplayView,
      modelSelectionOwnerKey,
      sessionId,
      showModelChangeNotice,
    ],
  );

  const handleSelectThought = useCallback(
    async (thought: string, modelContext: { provider: string; model: string }) => {
      if (!sessionId) {
        handleDraftSelectThought(thought);
        return;
      }
      // Root cause: changing only the draft left the remote on the old session tier. Reuse the full model-selection command;
      // the draft confirms only on ACK success; the command never rewrites the running turn's or accepted queue's frozen selection.
      await handleSelectModel(modelContext.provider, modelContext.model, modelContext, thought);
    },
    [handleDraftSelectThought, handleSelectModel, sessionId],
  );

  const handleRecoverCustomModelSelection = useCallback(
    async (value: string, sourceModel: ModelSelectionSource | null) => {
      const decoded = decodeCustomModelValue(value);
      if (!decoded?.providerId) {
        return;
      }
      const displayProvider = provider ?? ZCODE_AGENT_PROVIDER;
      let modelValue = value;
      if (!decoded.modelName) {
        const fallbackModel =
          modelSelectionView?.providers.find(
            (candidate) => candidate.providerId === decoded.providerId,
          )?.models[0]?.modelId ?? (modelSelectionView ? null : undefined);
        if (!fallbackModel) {
          logger.warn("[v4-pane] custom provider restore skipped: provider has no models", {
            customProviderId: decoded.providerId,
            workspacePath,
          });
          return;
        }
        modelValue = encodeCustomModelValue(decoded.providerId, fallbackModel);
      }
      const modelSelection = parseModelPickerValue(modelValue);
      // Cause: the custom-provider path of a configOptions error bypasses normal onSelectModel;
      // bound tasks reuse the same prompt entry, and draft state stays silent via that entry.
      showModelChangeNotice(sourceModel, {
        provider: modelSelection.providerId,
        model: modelSelection.modelId,
      });
      const store = useZCodeSessionStore.getState();
      store.setModelSelectionResolution(
        workspacePath,
        {
          selectedSupplierKey: buildCustomSupplierKey(decoded.providerId),
          isGhostSupplier: false,
          supplierMismatchReason: null,
        },
        workspaceIdentity,
      );
      store.setConfigOptionsStatus(workspacePath, "loading", workspaceIdentity);
      logger.info("[v4-pane] configOptions error custom provider recovery start", {
        modelId: modelSelection.modelId,
        providerId: modelSelection.providerId,
        workspaceIdentity: workspaceIdentity ?? null,
        workspacePath,
      });

      try {
        await zcodeTaskService.restartWorkspaceProcess({
          workspacePath,
          workspaceIdentity,
          provider: displayProvider,
          bumpRuntimeEpoch: true,
        });

        const prepareResult = await prepareWorkspaceWithZCodeSessionService({
          workspacePath,
          workspaceIdentity,
          provider: displayProvider,
          zcodeSessionService,
        });
        handleDraftSelectModel(modelSelection.providerId, modelSelection.modelId);
        store.setConfigOptions(workspacePath, prepareResult.configOptions ?? [], workspaceIdentity);
        store.setConfigOptionsStatus(workspacePath, "ready", workspaceIdentity);
        store.setSlashCommands(workspacePath, prepareResult.slashCommands ?? [], workspaceIdentity);
        logger.info("[v4-pane] configOptions error custom provider recovery done", {
          configOptionsCount: prepareResult.configOptions?.length ?? 0,
          modelId: modelSelection.modelId,
          providerId: modelSelection.providerId,
          workspacePath,
        });
      } catch (error) {
        store.setConfigOptionsStatus(workspacePath, "error", workspaceIdentity);
        logger.warn("[v4-pane] configOptions error custom provider recovery failed", {
          error: error instanceof Error ? error.message : String(error),
          modelId: modelSelection.modelId,
          providerId: modelSelection.providerId,
          workspacePath,
        });
        throw error;
      }
    },
    [
      provider,
      handleDraftSelectModel,
      sessionId,
      showModelChangeNotice,
      workspaceIdentity,
      workspacePath,
      zcodeSessionService,
      zcodeTaskService,
    ],
  );

  // Like the model, the mode belongs to the next Submission; selecting only updates the Composer.
  const handleSwitchMode = useCallback(
    (mode: string) => {
      handleDraftSwitchMode(mode);
    },
    [handleDraftSwitchMode],
  );

  // Compact entry of the context-usage panel (command text "/compact", reusing the slash parse path).
  const handleSendCompressionCommand = useCallback(
    (command: string) => {
      if (!sessionId) return;
      const parsed = parseV4VisibleSlashCommand(command);
      if (!parsed) return;
      const submission = createSubmissionFromComposer();
      if (!submission) return;
      void dispatchSlashCommand(
        parsed,
        sessionId,
        snapshotRef.current?.revision,
        undefined,
        undefined,
        submission,
      );
    },
    [createSubmissionFromComposer, dispatchSlashCommand, sessionId],
  );

  // Debugging accidental stops requires telling button from Esc; plain info is off in production, so use the lifecycle logger.
  const handleStop = useCallback(
    (source: "button" | "escape") => {
      const current = snapshotRef.current;
      if (!sessionId || !current?.control.canStop) {
        logger.lifecycle.info("[v4-pane] stop skipped (nothing running to stop)", {
          source,
          sessionId: sessionId ?? "",
        });
        return;
      }
      const foregroundExecutionId = current.control.activeWorks.find(
        (work) => work.foregroundExecutionId,
      )?.foregroundExecutionId;
      logger.lifecycle.info("[v4-pane] stop command sent", {
        source,
        sessionId,
        foregroundExecutionId: foregroundExecutionId ?? "",
      });
      void dispatchCommand(
        "stop",
        foregroundExecutionId ? { expectedForegroundExecutionId: foregroundExecutionId } : {},
        sessionId,
      ).catch((error) => {
        logger.lifecycle.warn(`[v4-pane] stop failed: ${String(error)}`);
      });
    },
    [dispatchCommand, sessionId],
  );

  const handlePauseGoal = useCallback(() => {
    const current = snapshotRef.current;
    if (!sessionId || !current?.availability.pauseGoal.allowed) return;
    void dispatchCommand("pauseGoal", {}, sessionId, current.revision).then((ack) => {
      if (ack.status !== "accepted" && ack.status !== "noop") {
        logger.warn(`[v4-pane] pauseGoal rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
      }
    });
  }, [dispatchCommand, sessionId]);

  const handleResumeGoal = useCallback(() => {
    const current = snapshotRef.current;
    if (!sessionId || !current?.availability.resumeGoal.allowed) return;
    void dispatchCommand("resumeGoal", {}, sessionId, current.revision).then((ack) => {
      if (ack.status !== "accepted" && ack.status !== "noop") {
        logger.warn(`[v4-pane] resumeGoal rejected: ${ack.status} ${ack.reasonCode ?? ""}`);
      }
    });
  }, [dispatchCommand, sessionId]);

  // Primary and assistant panes can be focused at once (each layout's own visibility), so focus alone
  // must not fight over the window Esc. With panels open, isolation follows DOM ownership; when closed
  // the Shell authorizes the primary pane to take pane-external Esc, so a stopped flow never hangs after
  // focus leaves the input. The window bubble phase is kept so mention/slash preventDefault and dialogs
  // win first. The voice-input shortcut reuses the same ownership test: inside the pane by event target,
  // outside only to the focused primary pane (isKeyboardEventForPane).
  const ownsComposerKeyboardShortcut = useCallback(
    (event: KeyboardEvent) =>
      isKeyboardEventForPane(event, paneRef.current, focused && allowEscapeStopOutsidePane),
    [allowEscapeStopOutsidePane, focused],
  );
  useEffect(() => {
    if (!focused || readOnly) return;
    if (!sessionId || !snapshot?.control.canStop) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!paneRef.current) return;
      if (!allowEscapeStopOutsidePane && !event.composedPath().includes(paneRef.current)) return;
      if (shouldIgnoreEscapeForStopGeneration(event)) return;
      event.preventDefault();
      handleStop("escape");
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    allowEscapeStopOutsidePane,
    focused,
    handleStop,
    readOnly,
    sessionId,
    snapshot?.control.canStop,
  ]);

  // handleStop takes a source (button/escape call sites), but ConversationComposer is memoized:
  // an inline onStop={() => handleStop("button")} changes identity every render and defeats the memo, and the composer
  // re-renders on every keystroke. Pin the button-variant reference; handleStop keeps its two entries.
  const handleStopFromButton = useCallback(() => handleStop("button"), [handleStop]);

  const handleRetrySubscribe = useCallback(() => {
    if (state.lifecycle?.state !== "faulted") {
      void lease?.store.retry();
      return;
    }
    // A faulted runtime cannot recover by repeating the single-task close; widening to the workspace must be the user's explicit choice.
    void (async () => {
      if (
        !(await confirmLifecycleRecovery({
          title: intl.formatMessage({ id: "taskList.recoverWorkspace" }),
          description: intl.formatMessage({ id: "taskList.recoverWorkspaceDescription" }),
          confirmLabel: intl.formatMessage({ id: "taskList.recoverWorkspace" }),
        }))
      )
        return;
      try {
        await zcodeTaskService.restartWorkspaceProcess({
          workspacePath,
          workspaceIdentity,
          provider: provider ?? ZCODE_AGENT_PROVIDER,
          bumpRuntimeEpoch: true,
        });
        await lease?.store.retry();
      } catch (error) {
        logger.warn("[session-lifecycle] workspace restore failed", { workspacePath, error });
        toast(intl.formatMessage({ id: "taskList.restartFailed" }));
      }
    })();
  }, [
    lease,
    state.lifecycle?.state,
    confirmLifecycleRecovery,
    intl,
    zcodeTaskService,
    workspacePath,
    workspaceIdentity,
    provider,
  ]);

  // loadOlder trigger (auto-prefetch near the top). Single-flight inside the store.
  const handleLoadOlder = useCallback(() => {
    return lease?.store.loadOlder();
  }, [lease]);

  const handleLoadAllOlder = useCallback(() => {
    return lease
      ? lease.store.loadAllOlder()
      : Promise.resolve({
          status: "stale" as const,
          logEpoch: snapshot?.logEpoch ?? "unknown",
        });
  }, [lease, snapshot?.logEpoch]);

  useEffect(() => {
    if (!shareActive || !sessionId || !hasOlderRows(snapshot)) return;
    const key = `${sessionId}:${snapshot?.logEpoch ?? "unknown"}`;
    if (shareHydratedSessionRef.current === key) return;
    shareHydratedSessionRef.current = key;
    void handleLoadAllOlder().catch((error) => {
      shareHydratedSessionRef.current = null;
      logger.warn("[conversation-share] failed to backfill the share directory", { error });
    });
  }, [handleLoadAllOlder, sessionId, shareActive, snapshot]);

  useEffect(() => {
    if (
      !sessionId ||
      !lease?.store ||
      !shouldAutoLoadIncompleteLeadingTurn(snapshot, state.loadingOlder)
    ) {
      return;
    }
    const firstRowId = snapshot?.rows.window[0]?.rowId;
    if (firstRowId === undefined) return;
    const cursorKey = `${sessionId}:${state.subscriptionId ?? "connecting"}:${firstRowId}`;
    if (autoLoadIncompleteTurnCursorRef.current === cursorKey) return;
    autoLoadIncompleteTurnCursorRef.current = cursorKey;

    // snapshotTailWindowRows truncates by row and can leave a long turn's header/user rows
    // outside the window. The old UI loadOlder-ed only on a scroll event reaching the top; with under a screen of content or scrollTop
    // already 0, no event fires, so only the assistant renders until the user scrolls down and back up. On a first turn
    // missing its header, backfill window by window at once; cursor dedup keeps the effect from spinning on empty ranges or failures.
    logger.debug("[v4-pane] cold snapshot first turn incomplete; fetching earlier rows", {
      firstRowId,
      sessionId,
      turnId: snapshot?.rows.window[0]?.turnId,
    });
    void lease.store.loadOlder();
  }, [lease, sessionId, snapshot, state.loadingOlder, state.subscriptionId]);

  // The subscribe ACK marks the store live before the initial snapshot arrives; keying on status alone
  // enables the editor in the no-projection window. A live session must wait for its first snapshot
  // before input.
  const connecting =
    sessionId !== null &&
    (snapshot === null || (state.status === "connecting" && !snapshot.runtimeInitialization));
  const errored = sessionId !== null && state.status === "error";
  // While the runtime is offline (reconnecting after a crash, or reconnection failed) the old snapshot's running items have no executor: the pill timer freezes at
  // the disconnect point, stop entries hide, and the post-reconnect CLI projection supplies the real terminal states.
  const runtimeOffline = sessionId !== null && snapshot !== null && state.status !== "live";
  const runtimeExitNotice = useAgentRuntimeExitNotice({ workspacePath, workspaceIdentity });
  const runtimeExitBanner = runtimeExitNotice.exit ? (
    <AgentRuntimeExitBanner exit={runtimeExitNotice.exit} onDismiss={runtimeExitNotice.dismiss} />
  ) : null;
  useSessionSubscriptionErrorTelemetry({
    supervisor: conversationTelemetry,
    sessionId,
    lastError: state.lastError,
    visible: errored && telemetryVisible && conversationTelemetryForegroundEnabled,
  });
  // Retry's product verdict belongs to the row-level authoritative projection. This only supplies the
  // command; whether the entry shows reads row.actions.canRetry alone -- never a second pane-phase guard.
  const retryActionsEnabled = runtimeReady && !readOnly && !selectionSideChat && Boolean(sessionId);
  // Fork availability is decided by the row-level row.actions.canFork (CLI stable-resolver projection)
  // together with the session lock availability.fork (compact); the pane supplies the command callback
  // only while the lock is open.
  const forkActionsEnabled =
    runtimeReady &&
    !readOnly &&
    !selectionSideChat &&
    Boolean(sessionId) &&
    snapshot?.availability.fork.allowed !== false;
  const forkToWorktreeSupport = useWorktreeSupport(
    workspacePath,
    workspaceIdentity,
    forkActionsEnabled && !compactForRemoteControl,
  );
  // Assistant conversations reuse the primary conversation's selection comment: the comment writes to
  // this pane's (child session's) own composer; assistant panes are no longer excluded.
  const selectionCommentSupported = useSelectionCommentSupport(
    workspacePath,
    workspaceIdentity,
    Boolean(sessionId) && !readOnly && !isMobileTextInputViewport,
  );
  // Keep the value's identity stable so per-render changes never bust every row component's memo.
  const forkDestinationValue = useMemo(
    () => ({
      forkToWorktree: forkToWorktreeSupport.visible ? handleForkToWorktree : null,
      available: forkToWorktreeSupport.available,
      inWorktree: Boolean(sessionWorktreeRoot),
    }),
    [
      forkToWorktreeSupport.available,
      forkToWorktreeSupport.visible,
      handleForkToWorktree,
      sessionWorktreeRoot,
    ],
  );
  // editUserQuery is already defended at the command layer against a newer real user query, and on
  // running submissions runs stop-barrier then rewind/rerun. The UI must not hide the entry for the
  // whole turn with a completed gate.
  const editActionsEnabled = runtimeReady && !readOnly && !selectionSideChat && Boolean(sessionId);
  const isDraft = sessionId === null;
  // Scroll restore must use the lease projection matching the sessionId. A session switch's render and
  // passive effect are not simultaneous; feeding the old lease's rows to the timeline early clamps the new memory against stale
  // heights, and later target rows become indistinguishable from that transient position.
  const timelineSnapshot =
    !isDraft && (lease === null || sessionLeaseReady) && snapshot?.sessionId === sessionId
      ? snapshot
      : null;
  const timelineRows = timelineSnapshot
    ? (state.editPresentation?.rows ?? timelineSnapshot.rows)
    : null;
  // The worktree-creation view overlays this session until the timeline shows content or the subscription errors (docs/git/worktree.md 3.3).
  const finishWorktreeHandoff = useZCodeSessionStore((store) => store.finishWorktreeHandoff);
  const timelineHasRows = (timelineRows?.totalCount ?? 0) > 0;
  useEffect(() => {
    if (sessionId && (timelineHasRows || errored))
      finishWorktreeHandoff(workspacePath, sessionId, workspaceIdentity);
  }, [
    errored,
    finishWorktreeHandoff,
    sessionId,
    timelineHasRows,
    workspaceIdentity,
    workspacePath,
  ]);
  const shareHandoverContext =
    snapshot?.sharedContextImport && "contextId" in snapshot.sharedContextImport
      ? snapshot.sharedContextImport
      : null;
  // Imported share conversations: read the persisted public rows for the read-only block atop the session.
  // The share page may be stale or offline, so read the local copy only -- never re-fetch the source.
  const [importedShare, setImportedShare] = useState<ImportedConversationShare | null>(null);
  const importedShareContextId =
    shareHandoverContext && shareHandoverContext.status !== "discarded"
      ? shareHandoverContext.contextId
      : null;
  useEffect(() => {
    if (!importedShareContextId || compactForRemoteControl) {
      setImportedShare(null);
      return;
    }
    let disposed = false;
    void conversationShareService
      .getImportedConversation({
        workspacePath,
        contextId: importedShareContextId,
      })
      .then((imported) => {
        if (disposed) return;
        setImportedShare(imported);
      })
      .catch((error: unknown) => {
        if (disposed) return;
        // The read-only block is an enhancement: render nothing when unavailable, never break the session.
        logger.warn("[conversation-share] failed to read imported share conversation", { error });
        setImportedShare(null);
      });
    return () => {
      disposed = true;
    };
  }, [compactForRemoteControl, conversationShareService, importedShareContextId, workspacePath]);
  // When no artifactNames entry matches, normalizeConversationShareMarkdown replaces file references in the body
  // with empty strings (deleting them). Without this map, file references silently vanish from the read-only block.
  const importedShareArtifactNames = useMemo(
    () =>
      new Map(
        (importedShare?.artifacts ?? []).map((artifact) => [
          artifact.artifactId,
          artifact.displayName,
        ]),
      ),
    [importedShare],
  );
  const importedShareArtifactWorkspaceRelativePaths = useMemo(() => {
    const entries: Array<[string, string]> = [];
    for (const artifact of importedShare?.artifacts ?? []) {
      if (artifact.workspaceRelativePath) {
        entries.push([artifact.artifactId, artifact.workspaceRelativePath]);
      }
    }
    return new Map(entries);
  }, [importedShare]);
  useLayoutEffect(() => {
    if (
      compactForRemoteControl ||
      !timelineBottomRequest ||
      timelineBottomRequest.taskId !== sessionId ||
      !importedShare ||
      importedShare.contextId !== importedShareContextId
    ) {
      return;
    }
    // The share block mounts async; keep the request until target task and local copy are both ready, then consume it once layout settles.
    const scrollToBottom = () => {
      const action = timelineScrollToBottomRef.current;
      if (!action) return false;
      action();
      return true;
    };
    let secondFrame: number | null = null;
    const firstFrame = window.requestAnimationFrame(() => {
      scrollToBottom();
      secondFrame = window.requestAnimationFrame(() => {
        if (!scrollToBottom()) return;
        useZCodeSessionStore
          .getState()
          .clearTimelineBottomRequest(
            workspacePath,
            timelineBottomRequest.requestId,
            workspaceIdentity,
          );
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
    };
  }, [
    compactForRemoteControl,
    importedShare,
    importedShareContextId,
    sessionId,
    timelineBottomRequest,
    workspaceIdentity,
    workspacePath,
  ]);
  const handleOpenImportedShareUrl = useCallback(() => {
    if (!shareHandoverContext || !onOpenBrowserUrl) return;
    // The canonical /cn/share/ path is what gets persisted; localization to the UI language happens at display/open time.
    onOpenBrowserUrl(localizeConversationShareUrl(shareHandoverContext.shareUrl, locale));
  }, [locale, onOpenBrowserUrl, shareHandoverContext]);
  const initialDraftConfigForDiagnostics = isDraft ? resolveInitialDraftConfig() : undefined;
  const telemetryDraftConfig = draftConfig;
  // The CLI V4 projection is the sole authority for running/count/manifest; the renderer no longer fires its own query after spawn
  // events to stitch a second state, which lost updates across concurrent children's in-flight refreshes.
  const subagents = snapshot?.subagents ?? EMPTY_SUBAGENT_PROJECTION;
  useEffect(() => {
    const next = new Map(
      [...pendingSubagentStopsRef.current].filter(([, pending]) => {
        if (pending.sessionId !== sessionId) return false;
        if (subagents.revision <= pending.revision) return true;
        const row = subagents.running.find(
          (candidate) => candidate.childSessionId === pending.childSessionId,
        );
        return row && (!row.stopControl || row.stopControl.executionId === pending.executionId);
      }),
    );
    if (next.size === pendingSubagentStopsRef.current.size) return;
    pendingSubagentStopsRef.current = next;
    setPendingSubagentStops(next);
  }, [sessionId, subagents.running]);
  const panelPendingSubagentStops = useMemo(
    () =>
      new Set(
        subagents.running.flatMap((row) => {
          const control = row.stopControl;
          return control &&
            sessionId &&
            pendingSubagentStops.has(
              JSON.stringify([sessionId, row.childSessionId, control.taskId, control.executionId]),
            )
            ? [JSON.stringify([control.taskId, control.executionId])]
            : [];
        }),
      ),
    [pendingSubagentStops, sessionId, subagents.running],
  );
  useEffect(() => {
    if (!sessionId || subagents.revision === 0 || !onSyncSubagentSessionTabs) return;
    onSyncSubagentSessionTabs({
      rootSessionId: rootSessionId ?? sessionId,
      parentSessionId: sessionId,
      validChildSessionIds: subagents.childSessionIds,
    });
  }, [
    onSyncSubagentSessionTabs,
    rootSessionId,
    sessionId,
    subagents.childSessionIds,
    subagents.revision,
  ]);
  useEffect(() => {
    if (!selectionSideChat || !sessionId) return;
    setSelectionSideChatBlocked(sessionId, Boolean(blockingInteractionId));
    return () => setSelectionSideChatBlocked(sessionId, false);
  }, [blockingInteractionId, selectionSideChat, sessionId]);
  const isOfficeMode = useIsOfficeMode();
  const controlLastError = snapshot?.control.lastError ?? null;
  const controlLastErrorKey = controlLastError
    ? createSessionErrorKey(snapshot?.sessionId ?? sessionId, controlLastError)
    : null;
  const projectedComposerError =
    controlLastError && controlLastErrorKey && !dismissedErrorKeys.includes(controlLastErrorKey)
      ? toComposerUiError(snapshot?.sessionId ?? sessionId, controlLastError)
      : null;
  // Official Server MCP unavailable (quota exhausted / no Coding Plan): the fact comes from
  // the structured marker on the tool row. Model quota is a separate channel; projection only.
  const mcpUnavailableNotice = useMemo(
    () => resolveMcpUnavailableNoticeInPartition(rowsPartition),
    [rowsPartition],
  );
  const quotaBanner = useV4SessionQuotaBanner({
    sessionId: snapshot?.sessionId ?? sessionId,
    error: controlLastError,
    errorKey: controlLastErrorKey,
    phase: snapshot?.control.phase ?? null,
    providerId: snapshot?.config.provider ?? null,
    modelId: snapshot?.config.model ?? null,
    usageStatsService: baseWorkspaceServices.usageStatsService,
    mcpUnavailableNotice,
  });
  // Root cause: which error shows and who owns dismissing were decided in two places -- rendering picked the banner by the not-dismissed state while the dismiss handler branched on the
  // raw state; after the user closed the model-unavailable banner, later projection-error banners kept hitting the already-closed entry and the button died.
  // Display and dismiss are now derived in one place, so they can no longer diverge.
  const composerBanner = useMemo<{ error: ZCodeUiError; dismiss: () => void } | null>(() => {
    if (draftModelReadinessError) {
      return { error: draftModelReadinessError, dismiss: dismissDraftModelReadinessError };
    }
    if (sendSubmissionError) {
      return { error: sendSubmissionError, dismiss: () => setSendSubmissionError(null) };
    }
    // A stale session model is the most actionable fact (it explains why sending is disabled) and shows before older projection errors.
    if (sessionModelUnavailable && sessionModelUnavailable.key !== dismissedModelUnavailableKey) {
      const { error, key } = sessionModelUnavailable;
      return { error, dismiss: () => setDismissedModelUnavailableKey(key) };
    }
    // provider_not_found/model_not_found from Core's residual paths (subagents, goal continuation) is the same fact and copy as the banner above;
    // while the model stays invalid it is not shown twice, so closing one banner never spawns an identical one.
    const projected =
      quotaBanner.takesOverError ||
      (sessionModelUnavailable &&
        projectedComposerError &&
        isModelNotInRegistryError(projectedComposerError))
        ? null
        : projectedComposerError;
    if (!projected || !controlLastErrorKey) return null;
    const key = controlLastErrorKey;
    return {
      error: projected,
      // v4 control.lastError is projection fact; dismissing the banner does not change the projection.
      // Only the current error's fingerprint is recorded, so the next render cannot instantly re-raise the same error; a new error (changed at/message) still shows.
      dismiss: () =>
        setDismissedErrorKeys((keys) => (keys.includes(key) ? keys : [...keys.slice(-19), key])),
    };
  }, [
    controlLastErrorKey,
    dismissDraftModelReadinessError,
    dismissedModelUnavailableKey,
    draftModelReadinessError,
    projectedComposerError,
    quotaBanner.takesOverError,
    sendSubmissionError,
    sessionModelUnavailable,
  ]);
  const composerError = composerBanner?.error ?? null;
  const retryConfigReadRow = snapshot?.rows.window.findLast(
    (row) => row.kind === "userInput" && row.origin === "realUser",
  );
  const retryConfigReadEnabled =
    retryActionsEnabled &&
    !isRunning &&
    isRequestVerificationConfigNetworkError(composerError) &&
    retryConfigReadRow?.actions?.canEdit === true &&
    Boolean(retryConfigReadRow.entityId);
  const handleRetryConfigRead = useCallback(() => {
    const current = snapshotRef.current;
    if (
      !retryActionsEnabled ||
      !current ||
      current.control.canStop ||
      !isRequestVerificationConfigNetworkError(current.control.lastError)
    )
      return;
    const row = current.rows.window.findLast(
      (item) => item.kind === "userInput" && item.origin === "realUser",
    );
    if (!row || row.kind !== "userInput" || !row.actions?.canEdit || !row.entityId) return;
    // With the config read failed there is no assistant row yet; reuse the authoritative edit command to rerun the original input, keeping attachments without appending a second message.
    const text = row.epilogueStart === undefined ? row.text : row.text.slice(0, row.epilogueStart);
    void handleEdit(
      { rowId: row.rowId, entityId: row.entityId },
      text,
      row.attachments,
      "preserve",
      row.conversationQuotes,
    ).catch((error: unknown) => {
      logger.warn("[v4-pane] retry-after-config-read-failure failed", { error });
    });
  }, [handleEdit, retryActionsEnabled]);
  useEffect(() => {
    setSendSubmissionError(null);
    setDismissedModelUnavailableKey(null);
  }, [sessionId]);
  const handleDismissComposerError = useCallback(() => composerBanner?.dismiss(), [composerBanner]);
  // A remote workspace's model catalog comes from the remote Registry; after a local config save, Provisioning pushes it down automatically,
  // so the missing-model banner only switches wording; configure/upgrade actions still point at the local machine.
  const modelConfigTarget: ChatErrorBannerModelConfigTarget = isRemoteWorkspaceIdentity(
    workspaceIdentity ?? "",
  )
    ? "remote"
    : "local";
  const handleOpenModelSettings = useCallback(() => {
    setPendingSettingsSectionIntent("modelProvider");
    openSettingsTab();
  }, [openSettingsTab]);
  const handleOpenModelUpgrade = useCallback(() => {
    if (!codingPlanUpgradeDialog) return;
    const providerId =
      sharedSettings?.providerFamilyDomain === "bigmodel"
        ? BUILTIN_MODEL_PROVIDER_IDS.bigmodelIndividualCodingPlan
        : BUILTIN_MODEL_PROVIDER_IDS.zaiIndividualCodingPlan;
    codingPlanUpgradeDialog.openCodingPlanUpgrade({ providerId });
  }, [codingPlanUpgradeDialog, sharedSettings?.providerFamilyDomain]);
  const handleOpenQuotaUpgrade = useCallback(() => {
    const providerId = quotaBanner.upgradeProviderId;
    if (!providerId || !codingPlanUpgradeDialog) return;
    const eventText = intl.formatMessage({
      id: quotaBanner.upgradeActionLabelId,
    });
    // The banner only establishes funnel context; coding_plan_upgrade_ck is still reported once the real purchase panel opens.
    codingPlanUpgradeDialog.openCodingPlanUpgrade({
      providerId,
      funnelContext: createCodingPlanFunnelContext({
        providerId,
        upgradeSource: "session_quota_alert",
        eventRegion: "app.session",
        eventText,
        entryPlanState: resolveCodingPlanEntryPlanState({
          providerId,
          displayStatus: "purchased",
          planLevel: "start",
        }),
      }),
    });
  }, [
    codingPlanUpgradeDialog,
    intl,
    quotaBanner.upgradeActionLabelId,
    quotaBanner.upgradeProviderId,
  ]);

  const handleConfirmShareDisclosure = useCallback(async () => {
    if (!sessionId || !shareDraft || sharePublishing) return;
    const productTurnIds = getConversationShareSelectedProductTurnIds(
      useConversationShareSelectionStore.getState(),
      sessionId,
    );
    if (productTurnIds.length === 0 || !shareTitle.trim()) return;
    const ttlMs = resolveConversationSharePublishTtlMs(
      shareDraft.ttlMs,
      sharePreflightMetaRef.current.ttlOptions,
    );
    const attemptKey = JSON.stringify({
      title: shareTitle.trim(),
      accessMode: shareDraft.accessMode,
      ttlMs: ttlMs ?? null,
      productTurnIds,
      revision: snapshot?.revision ?? null,
      logEpoch: snapshot?.logEpoch ?? null,
    });
    const shareAttempt = ensureConversationShareAttempt(
      getConversationShareDockState(useConversationShareSelectionStore.getState(), sessionId)
        .attempt,
      attemptKey,
      sessionId,
      { randomUUID: () => globalThis.crypto?.randomUUID?.() },
    );
    const operationId = `share-operation-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`;
    let activePhase = "collecting";
    let collectedWarnings: ConversationShareDisplayWarnings | null = null;
    const progressSubscription = conversationShareService.onDynamicPublishProgress(operationId)((
      progress,
    ) => {
      activePhase = progress.phase;
      updateShareDockState(sessionId, {
        progress: progress.phase === "complete" ? "checking" : progress.phase,
        completedArtifacts: progress.completedArtifacts,
        totalArtifacts: progress.totalArtifacts,
      });
      const warnings = sanitizeConversationShareWarnings(progress.warnings);
      if (warnings.length > 0) {
        collectedWarnings = {
          issues: warnings,
          issueCount: warnings.length,
          ...(progress.omittedWarningCount
            ? { omittedIssueCount: progress.omittedWarningCount }
            : {}),
        };
      }
    });
    updateShareDockState(sessionId, {
      attempt: shareAttempt,
      publishing: true,
      progress: "collecting",
      completedArtifacts: 0,
      totalArtifacts: 0,
      publishedShareUrl: null,
      error: null,
      warnings: null,
    });
    try {
      const share = await conversationShareService.publish(
        {
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
          ...(remoteSessionId ? { remoteSessionId } : {}),
          sessionId,
          title: shareTitle.trim(),
          accessMode: shareDraft.accessMode,
          ...(ttlMs === undefined ? {} : { ttlMs }),
          selection: { kind: "productTurns", productTurnIds },
          clientRequestId: shareAttempt.clientRequestId,
          disclosureAcceptedAt: shareAttempt.disclosureAcceptedAt,
          locale,
        },
        operationId,
      );
      const warnings = collectedWarnings as ConversationShareDisplayWarnings | null;
      updateShareDockState(sessionId, {
        publishedShareUrl: share.share_url,
        warnings,
      });
      // collectedWarnings is assigned only inside the progress callback; TS control-flow analysis misses the cross-closure write
      // and narrows it to null -- restore the real type explicitly here.
      if (warnings) {
        toast(
          intl.formatMessage(
            { id: "conversationShare.publishSucceededWithSkips" },
            { count: warnings.issueCount },
          ),
        );
      } else {
        toast(intl.formatMessage({ id: "conversationShare.publishSucceeded" }));
      }
    } catch (error) {
      const details = getConversationShareErrorDetails(error);
      // Transport errors such as 401 usually carry no server issues; do not degrade them to the generic collecting-stage copy.
      const resolvedMessageId = resolveConversationSharePublishErrorMessageId(error);
      const messageId =
        resolvedMessageId === "conversationShare.publishFailed" ? undefined : resolvedMessageId;
      updateShareDockState(sessionId, {
        attempt: retainConversationShareAttemptAfterFailure(
          shareAttempt,
          details.code,
          details.rejection?.rule,
        ),
        error:
          details.issues && details.issues.length > 0
            ? {
                issues: details.issues,
                issueCount: details.issueCount ?? details.issues.length,
                omittedIssueCount: details.omittedIssueCount,
                requestId: details.requestId,
                clientRequestId: details.clientRequestId,
                operationId,
                status: details.status,
                code: details.code,
                rejection: details.rejection,
              }
            : {
                issues: [
                  {
                    code: resolveConversationShareFallbackIssueCode(details),
                    scope: "transport",
                    phase: activePhase as "collecting" | "uploading" | "checking" | "complete",
                  },
                ],
                issueCount: 1,
                requestId: details.requestId,
                clientRequestId: details.clientRequestId,
                operationId,
                status: details.status,
                code: details.code,
                rejection: details.rejection,
                messageId,
                ...(details.retryAfterMs === undefined
                  ? {}
                  : { retryAfterSeconds: Math.ceil(details.retryAfterMs / 1000) }),
              },
      });
      logger.warn("[conversation-share] session publish failed", {
        sessionId,
        operationId,
        phase: activePhase,
        accessMode: shareDraft.accessMode,
        selectedProductTurnCount: productTurnIds.length,
        remoteWorkspace: Boolean(workspaceIdentity || remoteSessionId),
        errorName: details.name,
        kind: details.kind,
        ...(details.reasonCode === undefined ? {} : { reasonCode: details.reasonCode }),
        ...(details.diagnostics === undefined ? {} : { diagnostics: details.diagnostics }),
        ...(details.status === undefined ? {} : { status: details.status }),
        ...(details.code === undefined ? {} : { code: details.code }),
        ...(details.rejection ? { rejection: details.rejection } : {}),
        ...(details.requestId === undefined ? {} : { requestId: details.requestId }),
      });
    } finally {
      progressSubscription.dispose();
      updateShareDockState(sessionId, { publishing: false });
    }
  }, [
    conversationShareService,
    intl,
    remoteSessionId,
    sessionId,
    shareDraft,
    sharePublishing,
    shareTitle,
    snapshot?.logEpoch,
    snapshot?.revision,
    updateShareDockState,
    workspaceIdentity,
    workspacePath,
  ]);

  const handleCopyPublishedShare = useCallback(async () => {
    if (!publishedShareUrl || !navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(publishedShareUrl);
      toast(intl.formatMessage({ id: "conversationShare.copySucceeded" }));
      return true;
    } catch {
      toast(intl.formatMessage({ id: "conversationShare.copyFailed" }));
      return false;
    }
  }, [intl, publishedShareUrl]);

  const handleOpenPublishedShare = useCallback(() => {
    if (!publishedShareUrl || !onOpenBrowserUrl) return;
    // The server persists the canonical /cn/share/ path; the landing-page path is switched per UI language at open time.
    onOpenBrowserUrl(localizeConversationShareUrl(publishedShareUrl, locale));
  }, [locale, onOpenBrowserUrl, publishedShareUrl]);

  const handleCopyShareRequestId = useCallback(() => {
    const requestId = shareError?.requestId;
    if (!requestId || !navigator.clipboard?.writeText) {
      toast(intl.formatMessage({ id: "conversationShare.copyFailed" }));
      return;
    }
    void navigator.clipboard.writeText(requestId).then(
      () => toast(intl.formatMessage({ id: "conversationShare.copySucceeded" })),
      () => toast(intl.formatMessage({ id: "conversationShare.copyFailed" })),
    );
  }, [intl, shareError?.requestId]);

  const handleShareCancel = useCallback(() => {
    if (sharePublishing || !sessionId) return;
    closeShare(sessionId);
  }, [closeShare, sessionId, sharePublishing]);

  const handleConfirmShareSelection = useCallback(() => {
    if (!sharePublishing && sessionId) confirmShareSelection(sessionId);
  }, [confirmShareSelection, sessionId, sharePublishing]);

  const handleDismissShareError = useCallback(() => {
    if (sessionId) updateShareDockState(sessionId, { error: null });
  }, [sessionId, updateShareDockState]);
  const handleDismissShareWarnings = useCallback(() => {
    if (sessionId) updateShareDockState(sessionId, { warnings: null });
  }, [sessionId, updateShareDockState]);

  const handleDeselectShareTurn = useCallback(
    (productTurnId: string) => {
      if (!sessionId || !productTurnId) return;
      // Remove by product-turn identity for the whole turn: the service issue already carries productTurnId,
      // so do not index the UI's per-query list by turnOrdinal (the two numberings drift).
      deselectShareProductTurn(sessionId, productTurnId);
    },
    [deselectShareProductTurn, sessionId],
  );

  const handleShareTitleChange = useCallback(
    (value: string) => {
      if (!sessionId) return;
      updateShareDockState(sessionId, {
        title: value,
        disclosureAccepted: false,
        publishedShareUrl: null,
        error: null,
        warnings: null,
      });
    },
    [sessionId, updateShareDockState],
  );

  const handleShareAccessModeChange = useCallback(
    (accessMode: ConversationShareAccessMode) => {
      if (!sessionId) return;
      setShareAccessMode(sessionId, accessMode);
      updateShareDockState(sessionId, {
        disclosureAccepted: false,
        publishedShareUrl: null,
        error: null,
        warnings: null,
      });
    },
    [sessionId, setShareAccessMode, updateShareDockState],
  );

  const handleShareTtlChange = useCallback(
    (ttlMs: number) => {
      if (!sessionId) return;
      // TTL never changes the published content, so the sensitive-info confirmation stays; only the
      // old-input-bound result and error are cleared.
      setShareTtlMs(sessionId, ttlMs);
      updateShareDockState(sessionId, { publishedShareUrl: null, error: null, warnings: null });
    },
    [sessionId, setShareTtlMs, updateShareDockState],
  );

  // Inline callbacks would re-render the memoized confirm dock on every render; depend on the current session so a switch never writes back to the old one.
  const handleShareDisclosureAcceptedChange = useCallback(
    (accepted: boolean) => {
      if (sessionId) {
        updateShareDockState(sessionId, { disclosureAccepted: accepted });
      }
    },
    [sessionId, updateShareDockState],
  );

  const handleEditShareSelection = useCallback(() => {
    if (sharePublishing || publishedShareUrl || !sessionId) return;
    updateShareDockState(sessionId, { error: null });
    beginShareSelection(sessionId);
  }, [beginShareSelection, publishedShareUrl, sessionId, sharePublishing, updateShareDockState]);

  const handleShareConfirm = useCallback(() => {
    if (
      !shareDisclosureAccepted ||
      shareSelectionPanelVisible ||
      sharePreflight.status !== "ready" ||
      sharePreflight.blockingIssues.length > 0
    )
      return;
    void handleConfirmShareDisclosure();
  }, [
    handleConfirmShareDisclosure,
    shareDisclosureAccepted,
    shareSelectionPanelVisible,
    sharePreflight,
  ]);

  const handleShareSelectionToggle = useCallback(
    (rowId: number) => {
      if (sessionId) toggleShareRow(sessionId, rowId);
    },
    [sessionId, toggleShareRow],
  );

  const handleShareSelectionInspect = useCallback(
    (target: { unitIndex: number; rowId: number }) => {
      timelineScrollToQueryRef.current?.(target);
    },
    [],
  );

  const recoverableCommand = recoverableCommands[0] ?? null;
  const handleDismissPendingRecovery = useCallback(() => {
    if (!recoverableCommand) return;
    pendingCommandRegistry.dismissRecovery(
      recoverableCommand.sessionId,
      recoverableCommand.commandId,
    );
  }, [recoverableCommand]);
  const handleResendPendingCommand = useCallback(() => {
    if (!recoverableCommand) return;
    const replay = pendingCommandRegistry.consumeReplay({
      sessionId: recoverableCommand.sessionId,
      commandId: recoverableCommand.commandId,
    });
    if (!replay) return;
    void dispatchCommand(
      replay.type,
      replay.payload,
      replay.sessionId,
      replay.baseRevision,
      undefined,
      undefined,
      undefined,
      undefined,
      replay.clientContext?.projectId,
      replay.clientContext?.sessionCreateSource,
      undefined,
      replay.clientContext?.taskGroupId,
    )
      .then((ack) => {
        if (
          replay.type === "createSession" &&
          (ack.status === "accepted" || ack.status === "duplicate") &&
          ack.result?.type === "createSession"
        ) {
          const originWorkspace = replay.clientContext?.workspace;
          const originWorkspaceKey =
            originWorkspace?.workspaceIdentity?.trim() || originWorkspace?.workspacePath;
          if (originWorkspaceKey && originWorkspaceKey !== workspaceKey) {
            // Guard against stale UI/old closures triggering cross-workspace replay; the normal entry already filters in the hook.
            logger.error(
              "[v4-pending-command] rejecting cross-workspace createSession recovery result",
              {
                originWorkspaceKey,
                workspaceKey,
              },
            );
            return;
          }
          return handleDraftSessionCreated(
            ack.result.sessionId,
            replay.clientContext?.sessionCreateSource,
            replay.payload.firstInput ? ack.commandId : undefined,
            replay.clientContext?.taskGroupId,
          );
        }
      })
      .catch((error) => {
        // The new command is already in the registry; this transport failure can reconcile on the next connect.
        logger.warn("[v4-pending-command] user-confirmed resend failed", error);
      });
  }, [dispatchCommand, handleDraftSessionCreated, recoverableCommand, workspaceKey]);

  // The subagent side child tab is an observer view; reusing the plain SessionPane while
  // still creating the composer would suggest users can keep typing into the child session.
  const showQuotaBanner =
    quotaBanner.state.visible &&
    !quotaBanner.dismissed &&
    (!projectedComposerError || quotaBanner.takesOverError || quotaBanner.state.blocksSubmit);
  const statusCapsules = !isDraft ? (
    <ConversationStatusPanel
      workspacePath={workspacePath}
      gitCwd={sessionCwd}
      workspaceIdentity={workspaceIdentity}
      gitSummary={gitSummary}
      gitDirtyFileCount={gitDirtyFileCount}
      gitWorktreeReviewSourceId={gitWorktreeReviewSourceId}
      gitWorktreeChangeSummary={gitWorktreeChangeSummary}
      activeTaskChangeSummary={activeTaskChangeSummary}
      goal={selectionSideChat ? null : (snapshot?.goal ?? null)}
      plan={snapshot?.plan ?? null}
      backgroundWorks={snapshot?.backgroundWorks ?? []}
      runningSubagents={subagents.running}
      endedSubagents={subagents.ended}
      completedActivityCount={snapshot?.completedActivityCount}
      activitySummaryDismissed={snapshot?.activitySummaryDismissed}
      workflowRuns={snapshot?.workflowRuns?.runs ?? []}
      endedSubagentCount={subagents.endedTotal}
      rootSessionId={rootSessionId ?? sessionId ?? undefined}
      parentSessionId={sessionId ?? undefined}
      onRefreshGit={onRefreshGit}
      onOpenGitReview={onOpenGitReview}
      onPauseGoal={
        !readOnly && !selectionSideChat && snapshot?.availability.pauseGoal.allowed
          ? handlePauseGoal
          : undefined
      }
      onResumeGoal={
        !readOnly && !selectionSideChat && snapshot?.availability.resumeGoal.allowed
          ? handleResumeGoal
          : undefined
      }
      onOpenBackgroundBash={
        onOpenBackgroundBash && sessionId
          ? (work) =>
              onOpenBackgroundBash({
                workspacePath,
                workspaceIdentity: workspaceIdentity ?? undefined,
                remoteSessionId: remoteSessionId ?? undefined,
                rootSessionId: rootSessionId ?? sessionId,
                sessionId,
                workId: work.workId,
                title: work.title,
              })
          : undefined
      }
      onCancelBackgroundWork={readOnly || runtimeOffline ? undefined : handleCancelBackgroundWork}
      onStopSubagent={readOnly || runtimeOffline ? undefined : handleStopSubagent}
      timersPaused={runtimeOffline}
      pendingSubagentStops={panelPendingSubagentStops}
      onOpenSubagentSession={onOpenSubagentSession ? handleOpenSubagentSession : undefined}
      onOpenSubagentDirectory={
        onOpenSubagentDirectory && !compactForRemoteControl
          ? handleOpenSubagentDirectory
          : undefined
      }
      onOpenWorkflowRun={
        onOpenWorkflowRun && sessionId ? handleOpenWorkflowRunFromPanel : undefined
      }
      endedWorkflowRunCount={endedWorkflowRunCount}
      onOpenWorkflowRunDirectory={
        onOpenWorkflowRunDirectory && !compactForRemoteControl
          ? handleOpenWorkflowRunDirectoryFromPanel
          : undefined
      }
    />
  ) : null;

  const pendingGuideProjection = snapshot ? projectPendingGuideQueue(snapshot.queue) : null;
  // A child returning null does not make the React element falsy; the same visible queue gates both the
  // content and the blocking-state outer spacing.
  const visibleQueue = pendingGuideProjection?.visibleQueue ?? snapshot?.queue;
  const queueNode =
    sessionId && visibleQueue && visibleQueue.items.length > 0 ? (
      <ConversationQueuePanel
        key="conversation-queue"
        queue={visibleQueue}
        onDeleteItem={handleDeleteQueueItem}
        onEditItem={composerEdit.beginQueueItemEdit}
        pendingEditQueueItemId={composerEdit.pendingLockQueueItemId}
        editorId={composerEdit.editorId}
        activeEditQueueItemId={
          composerEdit.editSession?.target.kind === "queueItem"
            ? composerEdit.editSession.target.queueItemId
            : null
        }
        activeEditLockConfirmed={composerEdit.editSession?.lockConfirmed ?? false}
        onReleaseEditLock={composerEdit.releaseQueueItemEditLock}
        onFocusEditInComposer={composerEdit.requestEditFocus}
        onSendNow={handleSendQueuedNow}
        onMoveItem={handleReorderQueueItem}
        onResume={handleResumeQueue}
      />
    ) : null;
  const composerNode = readOnly ? null : (
    <ConversationComposer
      statusContent={showQuotaBanner ? null : statusCapsules}
      queueContent={blockingInteractionId ? null : queueNode}
      key="conversation-composer"
      // The snapshot still serves usage, routing, and run state; the toolbar mode/model merely reflect the Composer Draft below.
      snapshot={snapshot}
      inputPending={state.optimisticCommands.some((command) =>
        requiresAcceptedInputProjection(command.type),
      )}
      lifecycle={state.lifecycle}
      sessionId={sessionId}
      selectionCommentEnabled={selectionCommentSupported}
      // The draft taskId is still null, but prewarm already owns a separate AgentRuntime.
      // Hand the Skill catalog only the effective id, so the UI does not scan skills the prewarm runtime has yet to load.      skillCatalogSessionId={effectiveSessionId}
      pluginUiSessionId={effectiveSessionId}
      draftMode={isDraft}
      draftConfig={draftConfig}
      composerDraft={composerDraft}
      composerDraftScopeToken={composerDraftScopeToken}
      rootDraftScopeKey={composerScopeKey(newTaskComposerScope)}
      replaceComposerDraft={replaceComposerDraft}
      modelSelectionPending={modelSelectionPending}
      submissionReady={
        draftProjectReady &&
        composerSubmissionReady &&
        runtimeReady &&
        !recoveringDraft &&
        !modelSelectionPending
      }
      stageComposerContent={stageComposerContent}
      captureComposerContentLifecycleCommit={captureComposerContentLifecycleCommit}
      captureComposerSubmissionDraftTransaction={captureComposerSubmissionDraftTransaction}
      updateComposerContent={updateComposerContent}
      persistComposerContent={persistComposerContent}
      createSubmissionFromComposer={createSubmissionFromComposer}
      telemetryDraftConfig={telemetryDraftConfig}
      // The floating full-view window defaults to a bare composer: the draft project bar stays out of it; pick a project from the conversation tab.
      contextHeader={isDraft && !isFloatingPresentation ? draftComposerHeader : undefined}
      centered={isDraft}
      layout={isFloatingPresentation ? "inline" : "stacked"}
      workingDurationMs={
        floatingTurnRunning ? floatingLatestTurnSummary?.workDurationMs : undefined
      }
      blockingRequestId={blockingInteractionId}
      listenAddToChatEvents={focused}
      externalTextInsertRequest={focused && sessionId === null ? composerTextInsertRequest : null}
      onExternalTextInsertApplied={handleExternalTextInsertApplied}
      autoFocusEnabled={focused}
      ownsKeyboardShortcut={ownsComposerKeyboardShortcut}
      disabled={
        connecting ||
        draftRuntimeRebuilding ||
        composerEdit.pendingLockQueueItemId !== null ||
        quotaBanner.state.blocksSubmit
      }
      isWebRemoteControl={compactForRemoteControl}
      workspacePath={workspacePath}
      workspaceIdentity={workspaceIdentity}
      worktreeCwd={sessionWorktreeRoot ? sessionCwd : undefined}
      remoteSessionId={remoteSessionId ?? undefined}
      modelSelectionView={modelSelectionDisplayView}
      modelSelectionState={modelSelectionRead.state}
      modelSelectionReload={modelSelectionRead.reload}
      modelSelectionRefresh={modelSelectionRead.refresh}
      attachmentSessionId={effectiveSessionId}
      attachmentPut={attachmentPut}
      onRuntimeRestart={onRuntimeRestart}
      onRuntimeLifecycle={onRuntimeLifecycle}
      provider={provider}
      telemetryVisible={telemetryVisible && conversationTelemetryForegroundEnabled}
      readPlanIdentitySnapshot={readPlanIdentitySnapshot}
      onSendText={handleSendText}
      highspeedCard={activeHighspeedCard}
      highspeedActivationCardId={highspeedActivationCardId}
      onHighspeedActivationApplied={handleHighspeedActivationApplied}
      onDraftStateChange={handleComposerDraftStateChange}
      onTextChange={handleComposerTextChange}
      onSubmissionSettled={handleComposerSubmissionSettled}
      draftScopeId={composerEditScopeId}
      editFocusRequest={composerEdit.editSession?.focusRequest ?? 0}
      editSubmitRequest={composerEditSubmitRequest}
      editBar={
        composerEdit.editSession ? (
          <ComposerEditBar
            target={composerEdit.editSession.target}
            invalidReason={composerEdit.invalidReason}
            workspaceRewind={composerEdit.editSession.workspaceRewind}
            submitting={state.optimisticCommands.some(
              (command) => command.type === "editUserQuery" || command.type === "editQueueItem",
            )}
            onRewindWorkspace={handleComposerEditRewindWorkspace}
            onCancel={composerEdit.cancelEdit}
          />
        ) : undefined
      }
      onStop={handleStopFromButton}
      onSelectModel={handleSelectModel}
      onSelectThought={handleSelectThought}
      onSwitchMode={handleSwitchMode}
      onRecoverCustomModelSelection={handleRecoverCustomModelSelection}
      onSendCompressionCommand={handleSendCompressionCommand}
      modelGuide={modelGuide}
      error={composerError}
      onDismissError={handleDismissComposerError}
      onRetryInitialization={handleRetrySubscribe}
      onRetryError={retryConfigReadEnabled ? handleRetryConfigRead : undefined}
      onOpenModelSettings={handleOpenModelSettings}
      onOpenModelUpgrade={handleOpenModelUpgrade}
      modelConfigTarget={modelConfigTarget}
      onOpenCodeViewer={onOpenCodeViewer}
      suppressGoalCommands={selectionSideChat}
      appSlashCommands={appSlashCommands}
      onDropTargetControllerChange={handleDropTargetControllerChange}
    />
  );
  const sharePreflightContent = useMemo(
    () => (
      <ConversationSharePreflightStatus
        preflight={sharePreflight}
        onDeselectTurn={handleDeselectShareTurn}
        onRetryPreflight={retrySharePreflight}
      />
    ),
    [sharePreflight, handleDeselectShareTurn, retrySharePreflight],
  );
  const handleSelectAllShareRows = useCallback(
    (selected: boolean) => {
      if (sessionId) setAllPendingShareRows(sessionId, selected);
    },
    [sessionId, setAllPendingShareRows],
  );
  const sharePopoverContent =
    readOnly || !sessionId ? null : publishedShareUrl ? (
      <ConversationShareSuccessDock
        url={publishedShareUrl}
        title={shareTitle}
        warnings={shareWarnings}
        onOpen={handleOpenPublishedShare}
        onCopy={handleCopyPublishedShare}
        onDismiss={handleShareCancel}
      />
    ) : (
      <ConversationShareConfirmationDock
        preflightChecking={
          sharePreflight.status === "checking" ||
          sharePreflight.status === "stale" ||
          (sharePreflight.status === "idle" && preflightShareProductTurnIds.length > 0)
        }
        selectionEditing={shareSelectionPanelVisible}
        publishDisabled={
          sharePreflight.status !== "ready" || sharePreflight.blockingIssues.length > 0
        }
        preflightContent={sharePreflightContent}
        selectedCount={selectedShareProductTurnIds.length}
        totalCount={eligibleShareProductTurnIds.length}
        title={shareTitle}
        accessMode={shareDraft?.accessMode ?? DEFAULT_CONVERSATION_SHARE_ACCESS_MODE}
        ttlOptions={sharePreflightMetaRef.current.ttlOptions}
        ttlMs={shareDraft?.ttlMs ?? null}
        onTtlChange={handleShareTtlChange}
        progressLabel={intl.formatMessage({
          id:
            shareProgress === "uploading"
              ? "conversationShare.progress.uploading"
              : shareProgress === "checking"
                ? "conversationShare.progress.checking"
                : "conversationShare.progress.collecting",
        })}
        progressPhase={shareProgress}
        completedArtifacts={shareCompletedArtifacts}
        totalArtifacts={shareTotalArtifacts}
        pending={sharePublishing}
        error={shareError}
        warnings={shareWarnings}
        onDismissError={handleDismissShareError}
        onDismissWarnings={handleDismissShareWarnings}
        onCopyRequestId={handleCopyShareRequestId}
        onDeselectTurn={handleDeselectShareTurn}
        onTitleChange={handleShareTitleChange}
        onAccessModeChange={handleShareAccessModeChange}
        disclosureAccepted={shareDisclosureAccepted}
        onDisclosureAcceptedChange={handleShareDisclosureAcceptedChange}
        onCancel={handleShareCancel}
        onEditSelection={handleEditShareSelection}
        onConfirm={handleShareConfirm}
      />
    );
  // A stale directory still blocks input; the host's existing reason is placed back into the original input -- the pane never probes or restores the directory itself.
  const conversationBottomDockContent = readOnly ? (
    <>
      <ComposerStatusRow key={sessionId}>{statusCapsules}</ComposerStatusRow>
      {readOnlyReason ? (
        <div
          role="status"
          data-testid="v4-workspace-readonly-notice"
          className="w-full min-w-0 break-words rounded-xl border border-border bg-surface px-4 py-3 text-ui-base text-foreground-subtle"
        >
          {readOnlyReason}
        </div>
      ) : null}
    </>
  ) : (
    <>
      {showQuotaBanner ? (
        <ConversationQuotaBanner
          state={quotaBanner.state}
          onShown={quotaBanner.markShown}
          billingDiscountActive={billingDiscount.active}
          billingDiscountConfig={billingDiscount.config}
          upgradeActionLabelId={quotaBanner.upgradeActionLabelId}
          onUpgrade={
            quotaBanner.upgradeProviderId && codingPlanUpgradeDialog
              ? handleOpenQuotaUpgrade
              : undefined
          }
          onDismiss={quotaBanner.dismiss}
        />
      ) : null}
      {runtimeExitBanner}
      {recoverableCommand ? (
        <PendingCommandRecoveryBanner
          entry={recoverableCommand}
          onResend={
            recoverableCommand.replay.kind === "input" ? handleResendPendingCommand : undefined
          }
          onDismiss={handleDismissPendingRecovery}
        />
      ) : null}
      {/* Bugfix: v4 permission/question wait states are runtime-blocking interactions and must share the composer's
          timeline bottom dock; rendering outside SessionPane breaks the main-column width and crowds the lower half. */}
      {effectiveSessionId && snapshot?.sessionId === effectiveSessionId ? (
        <V4InteractionDialogs
          key="conversation-interactions"
          resolveRecentScope={resolveRecentScope}
          sessionId={effectiveSessionId}
          workspacePath={workspacePath}
          workspaceIdentity={workspaceIdentity}
          remoteSessionId={remoteSessionId ?? undefined}
          isWebRemoteControl={compactForRemoteControl}
          provider={provider}
          snapshot={snapshot}
          onPlanInteractionAccepted={
            compactForRemoteControl ? handleMobilePlanInteractionAccepted : undefined
          }
        />
      ) : null}
      {/* A blocking interaction hides only the editor; the queue is accepted input and must stay
          manageable. Standalone, it cancels the queue-to-composer negative margin without changing
          ownership of the command or data. */}
      {blockingInteractionId && queueNode ? <div className="pb-7">{queueNode}</div> : null}
      {composerNode}
      {composerEdit.editSession?.conflictPreview ? (
        <ConversationFileRewindDialog
          variant="editConflict"
          open
          onOpenChange={handleComposerEditConflictOpenChange}
          preview={composerEdit.editSession.conflictPreview}
          previewLoading={false}
          applying={false}
          error={null}
          onApply={() => {}}
          onConversationOnly={handleComposerEditConflictConversationOnly}
        />
      ) : null}
      {/* Office mode shows proactive task suggestions; coding mode keeps the original compact scenario entry. */}
      {/* The floating full-view window exposes the composer only; draft suggestions never enter it. */}
      {isDraft &&
      !isFloatingPresentation &&
      (!isOfficeMode || sharedSettings?.proactiveSuggestionsEnabled === true) ? (
        <ConversationDraftSuggestedPromptsContainer
          className={isOfficeMode ? "mt-4" : "mt-6"}
          proactive={isOfficeMode}
          onOpenAutomations={
            onOpenAutomationsMain && !compactForRemoteControl
              ? (automationTab) => onOpenAutomationsMain(undefined, automationTab)
              : undefined
          }
          workspacePath={workspacePath}
          workspaceIdentity={workspaceIdentity}
          remoteSessionId={remoteSessionId ?? undefined}
          isWebRemoteControl={compactForRemoteControl}
          isDesktop={isDesktop}
        />
      ) : null}
    </>
  );
  // Plugin UI images share the effective session with draft attachments; a first-send promotion does not migrate them.
  const pluginUiUploadAttachment = useCallback(
    async (input: { fileName: string; mime: string; dataBase64: string }) => {
      if (!effectiveSessionId) throw new Error("Plugin UI attachments need an open session");
      const { ref } = await attachmentPut({ sessionId: effectiveSessionId, ...input });
      const padding = input.dataBase64.endsWith("==") ? 2 : input.dataBase64.endsWith("=") ? 1 : 0;
      return {
        ref,
        fileName: input.fileName,
        mime: input.mime,
        bytes: Math.floor((input.dataBase64.length * 3) / 4) - padding,
      };
    },
    [attachmentPut, effectiveSessionId],
  );
  // The share dialog no longer replaces the input area, keeping the Composer and conversation scroll position stable.
  const conversationBottomDock = conversationBottomDockContent ? (
    <ConversationBottomDockTransition mode="chat">
      {conversationBottomDockContent}
    </ConversationBottomDockTransition>
  ) : null;

  const { agents: presentationAgents } = useSubagents(
    workspacePath,
    ZCODE_AGENT_PROVIDER,
    workspaceIdentity,
  );
  const agentPresentationCapabilities = useMemo(
    () => createAgentPresentationCapabilities(presentationAgents),
    [presentationAgents],
  );

  const paneContent = (
    <PluginUiSessionProvider
      workspacePath={workspacePath}
      workspaceIdentity={workspaceIdentity}
      remoteSessionId={remoteSessionId}
      sessionId={pluginUiRuntimeReady ? effectiveSessionId : null}
      readOnly={readOnly || !pluginUiRuntimeReady || (sessionId === null && !focused)}
      sendText={dispatchSendText}
      uploadAttachment={pluginUiUploadAttachment}
      projectionStore={pluginUiRuntimeReady ? lease?.store : null}
    >
      <div
        ref={paneRef}
        // Window-level shortcuts route by this mark into the owning conversation area (isKeyboardEventForPane)
        data-session-pane-root=""
        data-testid={testId(TID_V4_SESSION_PANE, paneId)}
        data-session-id={sessionId ?? "draft"}
        data-session-lifecycle={state.lifecycle?.state}
        data-session-generation={state.lifecycle?.generation}
        data-initial-draft-provider={initialDraftConfigForDiagnostics?.provider ?? ""}
        data-initial-draft-model={initialDraftConfigForDiagnostics?.model ?? ""}
        data-projection-seq={snapshot?.seq ?? ""}
        // Once the old panel is gone, diagnostics must still read the current session projection, never fall back to a possibly stale sidebar summary.
        data-goal-status={snapshot?.goal?.status}
        data-goal-objective={snapshot?.goal?.objective}
        data-running-subagent-ids={subagents.running.map((item) => item.childSessionId).join(",")}
        data-running-subagent-work-ids={(snapshot?.backgroundWorks ?? [])
          .filter((work) => work.kind === "subagent" && work.status === "running")
          .map((work) => work.childSessionId ?? work.workId)
          .join(",")}
        data-v4-conversation-drop-target="true"
        onDragOver={effectiveDropTargetController?.onDragOver}
        onDragLeave={effectiveDropTargetController?.onDragLeave}
        onDrop={effectiveDropTargetController?.onDrop}
        className={cn(
          "relative flex h-full min-h-0 flex-col",
          compactForRemoteControl && "min-w-0",
        )}
      >
        {effectiveDropTargetController?.active ? (
          <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-accent/55 backdrop-blur-sm">
            <div className="flex items-center gap-2 rounded-full border border-border bg-accent px-4 py-2 text-ui-base text-foreground shadow-sm">
              <Hand className="size-4 text-foreground" />
              <span>
                {intl.formatMessage({
                  id:
                    effectiveDropTargetController.kind === "workspace"
                      ? "chat.composer.workspaceFileDragHint"
                      : "chat.attachments.dragHint",
                })}
              </span>
            </div>
          </div>
        ) : null}
        <ConversationHeader
          title={snapshot?.meta.title ?? ""}
          onClosePane={onClosePane}
          workspaceBadge={workspaceBadge}
        />

        <div
          ref={conversationLayoutContainerRef}
          className={cn(
            "@container/conversation relative flex min-h-0 flex-1 flex-col",
            compactForRemoteControl && "min-w-0",
          )}
        >
          {sessionId && !compactForRemoteControl ? (
            <ConversationSharePopover
              key={sessionId}
              sessionId={sessionId}
              open={shareActive}
              publishing={sharePublishing}
              selecting={shareSelectionPanelVisible}
              onClose={handleShareCancel}
              onCancelSelection={dismissShareSelectionPanel}
            >
              {sharePopoverContent}
            </ConversationSharePopover>
          ) : null}
          <ConversationShareSelectionPanel
            visible={shareSelectionPanelVisible}
            items={shareItems}
            selectedRowIds={pendingShareRowIds}
            selectedCount={pendingShareTurnCount}
            preflight={sharePreflight}
            onSelectAllChange={handleSelectAllShareRows}
            onToggle={handleShareSelectionToggle}
            onInspect={handleShareSelectionInspect}
            onConfirm={handleConfirmShareSelection}
            onCancel={dismissShareSelectionPanel}
          />

          {readOnly && controlLastError ? (
            <div
              role="alert"
              data-testid="v4-subagent-readonly-error"
              className="mx-4 mt-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-hover)] px-3 py-2 text-ui-base text-[var(--color-danger)]"
            >
              {controlLastError.message}
            </div>
          ) : null}

          {errored && remoteAvailable ? (
            <>
              <SessionSubscriptionErrorPanel
                error={state.lastError ?? intl.formatMessage({ id: "chat.error.connectionLost" })}
                sessionId={sessionId}
                workspacePath={workspacePath}
                onReconnect={handleRetrySubscribe}
                reconnectLabel={
                  state.lifecycle?.state === "faulted"
                    ? intl.formatMessage({ id: "taskList.recoverWorkspace" })
                    : undefined
                }
              />
              {/* The error panel replaces the timeline and its bottom area; the cause banner must follow it, or a
                  failed reconnect loses its explanation. It stays at the pane bottom: the top-right corner holds
                  the floating status capsule, which would cover the banner's dismiss button. */}
              {runtimeExitBanner ? (
                <div className="mx-auto w-full max-w-2xl shrink-0 px-4">{runtimeExitBanner}</div>
              ) : null}
            </>
          ) : (
            <SessionPluginReferenceIconBoundary
              enabled={pluginReferenceIconsEnabled}
              remoteSessionId={remoteSessionId}
              sessionId={sessionId}
              workspaceIdentity={workspaceIdentity}
              workspacePath={workspacePath}
            >
              <BotGroupDeliveryProvider
                taskId={sessionId}
                workspacePath={workspacePath}
                workspaceIdentity={workspaceIdentity}
              >
                <ForkDestinationContext.Provider value={forkDestinationValue}>
                  <ConversationTimeline
                    compactForRemoteControl={compactForRemoteControl}
                    scrollToBottomActionRef={timelineScrollToBottomRef}
                    scrollToQueryActionRef={timelineScrollToQueryRef}
                    selectionPanelLayoutContainerRef={conversationLayoutContainerRef}
                    rows={timelineRows?.window ?? []}
                    pendingGuides={timelineSnapshot ? pendingGuideProjection?.pendingGuides : []}
                    apiRetry={timelineSnapshot?.control.apiRetry ?? null}
                    totalCount={timelineRows?.totalCount ?? 0}
                    sessionKey={sessionId ?? "draft"}
                    scrollMemoryKey={timelineScrollMemoryKey}
                    rowContext={rowContext}
                    onFork={forkActionsEnabled ? handleFork : undefined}
                    onRetry={retryActionsEnabled ? handleRetry : undefined}
                    onFeedbackChange={
                      !readOnly && !selectionSideChat && sessionId
                        ? handleAssistantFeedback
                        : undefined
                    }
                    onEdit={editActionsEnabled ? composerEdit.beginUserQueryEdit : undefined}
                    canLoadOlder={
                      !state.editPresentation && timelineSnapshot
                        ? hasOlderRows(timelineSnapshot)
                        : false
                    }
                    loadingOlder={timelineSnapshot ? state.loadingOlder : false}
                    onLoadOlder={handleLoadOlder}
                    onLoadAllOlder={state.editPresentation ? undefined : handleLoadAllOlder}
                    turnNavigatorDirectoryRevision={state.turnNavigatorDirectoryRevision}
                    bottomDock={conversationBottomDock}
                    hideTurnNavigator={shareSelectionPanelVisible && !compactForRemoteControl}
                    backgroundScrollLocked={false}
                    headerSlot={
                      // unsupportedRowCount opens this gate too: when this build skips every row of the
                      // copy, rows is empty but the read-only block must stay to show the update-required
                      // notice -- the whole block must not vanish.
                      importedShare &&
                      (importedShare.rows.length > 0 || importedShare.unsupportedRowCount > 0) ? (
                        <ConversationShareImportNotice
                          rows={importedShare.rows}
                          contentBlocks={importedShare.contentBlocks}
                          unsupportedRowCount={importedShare.unsupportedRowCount}
                          artifactNames={importedShareArtifactNames}
                          artifactWorkspaceRelativePaths={
                            importedShareArtifactWorkspaceRelativePaths
                          }
                          workspacePath={workspacePath}
                          {...(workspaceIdentity ? { workspaceIdentity } : {})}
                          {...(remoteSessionId
                            ? { workspaceRemoteSessionId: remoteSessionId }
                            : {})}
                          locale={locale}
                          theme={theme}
                          codePreviewSettings={codePreviewSettings}
                          onOpenShareUrl={onOpenBrowserUrl ? handleOpenImportedShareUrl : undefined}
                          onOpenFileLink={onOpenFileLink}
                          onOpenCodeViewer={onOpenCodeViewer}
                        />
                      ) : null
                    }
                    emptyState={
                      !remoteAvailable ? (
                        <div className="p-6 text-center text-ui-base text-foreground-subtle">
                          {intl.formatMessage({ id: "remote.conversation.placeholder" })}
                        </div>
                      ) : isDraft ? (
                        <div data-testid={TID_CHAT_EMPTY} className="w-full">
                          <ConversationDraftEmptyState
                            compactForRemoteControl={compactForRemoteControl}
                          />
                        </div>
                      ) : null
                    }
                    // The floating form exposes only the bottom composer; an empty session must stay bottom-anchored, never centered.
                    centerEmptyStateWithDock={isDraft && !isFloatingPresentation}
                    floatingComposerDock={isFloatingPresentation}
                    onComposerDockHeightChange={
                      isFloatingPresentation && focused
                        ? panePresentation.reportComposerDockHeight
                        : undefined
                    }
                    onLatestTurnSummaryChange={
                      isFloatingPresentation && focused
                        ? handleFloatingLatestTurnSummaryChange
                        : undefined
                    }
                    compactEmptyStateWithDock={compactForRemoteControl}
                    conversationFindQuery={!isDraft && focused ? conversationFindQuery : ""}
                    conversationFindActiveIndex={
                      !isDraft && focused ? conversationFindActiveIndex : -1
                    }
                    conversationFindNavigationRequestId={
                      !isDraft && focused ? conversationFindNavigationRequestId : 0
                    }
                    onConversationFindMatchStateChange={
                      !isDraft && focused ? onConversationFindMatchStateChange : undefined
                    }
                    searchResultHighlightRequest={isDraft ? null : searchResultHighlightRequest}
                    onSearchResultHighlightDone={onSearchResultHighlightDone}
                    sessionPhase={isDraft ? undefined : snapshot?.control.phase}
                    selectionActions={
                      // The assistant conversation (selection side chat) reuses the primary conversation's selection-comment flow:
                      // handleAddSelectionToCurrentTask writes under this pane's sessionId (the child session),
                      // so the note lands in the assistant conversation's own composer. Assistant panes offer no nested assistant.
                      // enabled follows focused (sidebar visible and active tab) plus the blocked state; collapsing the sidebar, switching tabs,
                      // or a blocker all converge on the same enabled->false path, closing the popover and dropping unsaved input.
                      !isDraft && sessionId && !readOnly && !isMobileTextInputViewport
                        ? {
                            enabled: resolveConversationSelectionTooltipEnabled({
                              selectionActionsEnabled: focused && !blockingInteractionId,
                              partialShareActive: shareActive,
                            }),
                            commentEnabled: selectionCommentSupported,
                            annotationWorkspaceKey: workspaceKey,
                            onAddToCurrentTask: handleAddSelectionToCurrentTask,
                            ...(selectionSideChat
                              ? {}
                              : {
                                  sideActionDisabled: selectionSideActionBlocked,
                                  onAskInSideChat: handleOpenSelectionSideConversation,
                                }),
                          }
                        : undefined
                    }
                  />
                </ForkDestinationContext.Provider>
              </BotGroupDeliveryProvider>
            </SessionPluginReferenceIconBoundary>
          )}
        </div>
      </div>
    </PluginUiSessionProvider>
  );
  return (
    <ToolPresentationCapabilitiesProvider value={agentPresentationCapabilities}>
      <GitBranchActionsHost
        scopeKey={JSON.stringify([workspaceIdentity, sessionId, sessionCwd ?? workspacePath])}
        workspacePath={sessionCwd ?? workspacePath}
        gitSummary={gitSummary}
        dirtyFileCount={gitDirtyFileCount ?? 0}
        onRefreshGit={onRefreshGit}
      >
        {paneContent}
      </GitBranchActionsHost>
    </ToolPresentationCapabilitiesProvider>
  );
}

/** SessionPane root selector; matches data-session-pane-root on the root element. */
const SESSION_PANE_ROOT_SELECTOR = "[data-session-pane-root]";
// TaskFindDialog's inline find bar is a non-modal dialog with aria-modal="false"; let it through.
const MODAL_DIALOG_SELECTOR = '[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"]';

/**
 * Conversation-area routing for window-level shortcuts (docs/chat/composer-voice-input.md, Shortcuts).
 * One window can host several SessionPanes (splits, sidebar assistant panes, hidden workspaces), each listening on window;
 * ownership follows the conversation area the event target lives in, so exactly one pane reacts:
 * - target inside a SessionPane root: that pane only;
 * - target outside every SessionPane: unhandled inside a modal dialog, otherwise only the pane opting into pane-external keys.
 */
function isKeyboardEventForPane(
  event: KeyboardEvent,
  pane: HTMLElement | null,
  acceptOutsidePane: boolean,
): boolean {
  if (!pane) return false;
  const target = event.target instanceof Element ? event.target : null;
  const targetPane = target?.closest(SESSION_PANE_ROOT_SELECTOR) ?? null;
  if (targetPane) return targetPane === pane;
  if (target?.closest(MODAL_DIALOG_SELECTOR)) return false;
  return acceptOutsidePane;
}
