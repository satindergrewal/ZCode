import { useMemo } from "react";
import type { WorkflowRunArtifactSummary } from "@zcode/shared/zcode-protocol-v4";
import {
  WorkflowCompletionCard,
  type WorkflowCompletionFigures,
} from "@/components/workflow-timeline/WorkflowCompletionCard.js";
import {
  completionArtifactLayout,
  completionPreviewIds,
} from "@/components/workflow-timeline/WorkflowCompletionArtifacts.js";
import type { WorkflowCompletionArtifact } from "@/components/workflow-timeline/WorkflowArtifactTile.js";
import {
  useWorkflowRunArtifacts,
  type WorkflowRunArtifactView,
} from "@/hooks/useWorkflowRunArtifacts.js";
import {
  WorkflowRunSaveSlotsBoundary,
  type WorkflowRunSaveSlots,
  type WorkflowRunSaveSlotsHost,
} from "@/project-workflow/WorkflowRunSaveControls.js";
import type { ConversationRowRenderContext } from "@/v4/conversationRowContext.js";
import { WorkflowArtifactTilePreview } from "@/app-shell/workflow-artifacts/WorkflowArtifactTilePreview.js";
import { useHasV4Conversation } from "@/v4/V4ConversationContext.js";
import type { WorkflowTurnCompletion } from "@/v4/workflowTurnCompletion.js";

/**
 * Completion-card wiring: attach the parsed completion facts to
 * host callbacks and artifact data. Callback presence is the gate (mirroring `ConversationWorkflowDigests`): the expand
 * control needs `onOpenWorkflowRun` + sessionId + the joined `toolCallId`; tiles and pills need `onOpenWorkflowArtifact`
 * + sessionId (no toolCallId; same gate as the notification row).
 *
 * The artifact list is notification-payload-first (persisted with the notification, survives cold recovery); when a session is
 * present, the existing artifact hooks enrich it with byte counts / provenance / dashboard spec / deliverable flags and attach
 * previews to deliverable frames. Hosts without session context (static render, replay)
 */
export function ConversationWorkflowCompletion({
  completion,
  context,
  turnKey,
}: {
  completion: WorkflowTurnCompletion;
  context: ConversationRowRenderContext;
  turnKey: string;
}) {
  const hasConversation = useHasV4Conversation();
  const sessionId = context.sessionId ?? undefined;
  const { summary } = completion;
  const run = summary?.run;
  const candidates = context.workflowSaveCandidatesByRunId?.get(completion.runId);

  const figures: WorkflowCompletionFigures = {
    ...(completion.durationMs === undefined ? {} : { durationMs: completion.durationMs }),
    ...(run === undefined
      ? {}
      : {
          tokens: run.usage.spentTokens,
          subagents: run.actors.length,
          // The card does not say steps: the fourth cell counts stages entered; marker-less scripts have none, the cell shows `—`.
          ...(run.phases !== undefined && run.phases.length > 0
            ? { phases: run.phases.length }
            : {}),
        }),
  };
  const onOpenRun =
    context.onOpenWorkflowRun && sessionId && summary?.toolCallId
      ? () =>
          context.onOpenWorkflowRun?.({
            parentSessionId: sessionId,
            toolCallId: summary.toolCallId!,
            runId: completion.runId,
            workflowName: completion.name,
          })
      : undefined;
  // Open requests are built from the list at hand, hence a factory keyed by the list rather than a closed-over callback:
  // cold state only has the notification payload (`contentType`, no `sourcePath`), while on the live path
  // `WorkflowCompletionWithData` rebuilds it from the enriched copy so provenance comes along. The host uses `contentType`
  // to open html artifacts directly in a browser tab.
  const openArtifactFrom =
    context.onOpenWorkflowArtifact && sessionId
      ? (artifacts: readonly WorkflowCompletionArtifact[]) => (artifactId: string) => {
          const artifact = artifacts.find((candidate) => candidate.id === artifactId);
          context.onOpenWorkflowArtifact?.({
            parentSessionId: sessionId,
            runId: completion.runId,
            artifactId,
            ...(artifact?.title === undefined ? {} : { title: artifact.title }),
            ...(artifact?.contentType === undefined ? {} : { contentType: artifact.contentType }),
            ...(artifact?.sourcePath === undefined ? {} : { sourcePath: artifact.sourcePath }),
          });
        }
      : undefined;
  const onOpenArtifact = openArtifactFrom?.(completion.artifacts);

  // 表头那一对控件（docs/dynamic-workflow/transcript-and-notifications.md「Saving the run,
  // and running it again」）。两道门在 `onSendWorkflowSaveRequest` 的供给点上，与 Resume 同一处；
  // 芯片不受门的影响——它说的是磁盘上有没有那份文件，不是这张卡能不能动它。
  const saveHost: WorkflowRunSaveSlotsHost = {
    sessionId: sessionId ?? undefined,
    workspacePath: context.workspacePath,
    ...(context.workspaceIdentity === undefined
      ? {}
      : { workspaceIdentity: context.workspaceIdentity }),
    ...(context.workspaceRemoteSessionId === undefined
      ? {}
      : { remoteSessionId: context.workspaceRemoteSessionId }),
    runId: completion.runId,
    runName: completion.name,
    ...(candidates === undefined ? {} : { candidates }),
    canSave: context.onSendWorkflowSaveRequest !== undefined,
    ...(context.onSendWorkflowSaveRequest === undefined
      ? {}
      : { sendLead: context.onSendWorkflowSaveRequest }),
  };

  const shared = {
    artifactsTruncated: completion.artifactsTruncated,
    figures,
    name: completion.name,
    testIdKey: turnKey,
    ...(onOpenRun === undefined ? {} : { onOpenRun }),
    ...(onOpenArtifact === undefined ? {} : { onOpenArtifact }),
  };

  // 没有会话上下文（静态渲染、回放）：就是原来那张卡，一个控件都没有（spec「Gates」）。
  if (!hasConversation || sessionId === undefined) {
    return <WorkflowCompletionCard {...shared} artifacts={completion.artifacts} />;
  }
  return (
    <WorkflowRunSaveSlotsBoundary host={saveHost}>
      {(slots) => (
        <WorkflowCompletionWithData
          completion={completion}
          live={run?.artifacts}
          sessionId={sessionId}
          shared={withSaveSlots(shared, slots)}
          theme={context.theme}
          {...(openArtifactFrom === undefined ? {} : { openArtifactFrom })}
        />
      )}
    </WorkflowRunSaveSlotsBoundary>
  );
}

/** 把两个槽位并进卡的公共 props；缺席的槽位不写键（exactOptionalPropertyTypes）。 */
function withSaveSlots<T extends object>(shared: T, slots: WorkflowRunSaveSlots | null): T {
  if (slots === null) return shared;
  return {
    ...shared,
    ...(slots.leading === null ? {} : { headerLeading: slots.leading }),
    ...(slots.trailing === null ? {} : { headerTrailing: slots.trailing }),
  };
}

/**
 * Notification-payload list + hook-view enrichment. Order and identity follow the payload (the fact at notification time, deliverables first);
 * when the payload was truncated (> 8), further journal artifacts are appended, feeding the index or the N-more row. Flags and notes count
 * when either source has them (old payloads lack both keys; the hook restores them from the journal).
 */
function mergeCompletionArtifacts(
  base: readonly WorkflowCompletionArtifact[],
  views: readonly WorkflowRunArtifactView[],
): WorkflowCompletionArtifact[] {
  const byId = new Map(views.map((view) => [view.id, view] as const));
  const merged = base.map((artifact) => {
    const view = byId.get(artifact.id);
    if (view === undefined) return artifact;
    byId.delete(artifact.id);
    return {
      ...artifact,
      version: Math.max(artifact.version ?? 1, view.version),
      ...(view.contentType === undefined ? {} : { contentType: view.contentType }),
      ...(view.bytes === undefined ? {} : { bytes: view.bytes }),
      ...(view.sourcePath === undefined ? {} : { sourcePath: view.sourcePath }),
      ...(view.spec === undefined ? {} : { spec: view.spec }),
      ...(view.description === undefined ? {} : { description: view.description }),
      ...(view.primary === true ? { primary: true as const } : {}),
      itemCount: view.itemCount,
    } satisfies WorkflowCompletionArtifact;
  });
  for (const view of byId.values()) {
    merged.push({
      id: view.id,
      kind: view.kind,
      version: view.version,
      itemCount: view.itemCount,
      ...(view.title === undefined ? {} : { title: view.title }),
      ...(view.contentType === undefined ? {} : { contentType: view.contentType }),
      ...(view.bytes === undefined ? {} : { bytes: view.bytes }),
      ...(view.sourcePath === undefined ? {} : { sourcePath: view.sourcePath }),
      ...(view.spec === undefined ? {} : { spec: view.spec }),
      ...(view.description === undefined ? {} : { description: view.description }),
      ...(view.primary === true ? { primary: true as const } : {}),
    });
  }
  return merged;
}

function WorkflowCompletionWithData({
  completion,
  live,
  openArtifactFrom,
  sessionId,
  shared,
  theme,
}: {
  completion: WorkflowTurnCompletion;
  live: readonly WorkflowRunArtifactSummary[] | undefined;
  /** Factory for the open request; absent means the host provides no open capability (same gate as `shared.onOpenArtifact`). */
  openArtifactFrom?: (
    artifacts: readonly WorkflowCompletionArtifact[],
  ) => (artifactId: string) => void;
  sessionId: string;
  shared: Omit<Parameters<typeof WorkflowCompletionCard>[0], "artifacts" | "renderPreview">;
  theme: ConversationRowRenderContext["theme"];
}) {
  const state = useWorkflowRunArtifacts({
    sessionId,
    runId: completion.runId,
    ...(live === undefined ? {} : { live }),
  });
  const artifacts = useMemo(
    () => mergeCompletionArtifacts(completion.artifacts, state.artifacts),
    [completion.artifacts, state.artifacts],
  );
  // `artifactsTruncated` says the notification payload was cut at 8, while the list rendered here is already completed from live projection /
  // journal (artifact-heavy runs are the norm), yet `+N` and the N-more row still render ellipsis per the payload flag - the user sees
  // more-coming ellipsis although the number is known. Once the list is complete the flag is void; only old CLIs (no journal) or pending
  // answers keep the ellipsis, when the number is genuinely unknown.
  const artifactsTruncated = shared.artifactsTruncated === true && !state.complete;
  const renderPreview = (artifact: WorkflowCompletionArtifact) => (
    <WorkflowArtifactTilePreview
      artifact={artifact}
      key={`${artifact.id}:${artifact.version ?? 1}`}
      runId={completion.runId}
      sessionId={sessionId}
      theme={theme}
    />
  );
  // Only rendered frames get previews - today only deliverable rows have frames; index rows and the N-more row read no bytes.
  const previewIds = useMemo(
    () => completionPreviewIds(completionArtifactLayout(artifacts, artifactsTruncated)),
    [artifacts, artifactsTruncated],
  );
  // Rebuild the callback from the enriched list: `sourcePath` missing on the payload and `contentType` missing on old payloads
  // are restored from journal / live projection, so the click carries everything.
  const onOpenArtifact = openArtifactFrom?.(artifacts);
  return (
    <WorkflowCompletionCard
      {...shared}
      {...(onOpenArtifact === undefined ? {} : { onOpenArtifact })}
      artifactsTruncated={artifactsTruncated}
      artifacts={artifacts}
      renderPreview={(artifact) =>
        previewIds.has(artifact.id) ? renderPreview(artifact) : undefined
      }
    />
  );
}
