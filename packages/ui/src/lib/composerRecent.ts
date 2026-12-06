import { isHighspeedProviderId } from "@zcode/shared";
import { modelSelectionSchema, type ModelSelection } from "@zcode/shared/model-selection";
import { submissionModeSchema, type SubmissionMode } from "@zcode/shared/zcode-protocol-v4";
import type { ModelSelectionView } from "@zcode/services";
import { logger } from "@/logger.js";
import { composerScopeKey, type ComposerScope } from "@/v4/composer/composerDraftStore.js";

// Keeps the legacy key; reads stay compatible with history entries storing ModelSelection only.
const COMPOSER_RECENT_KEY_PREFIX = "zcode-model-selection-recent-v1";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface ComposerRecent {
  readonly modelSelection?: ModelSelection;
  readonly mode?: SubmissionMode;
}

interface RecentScopeReceipt {
  scope: ComposerScope;
  order: number;
}

export interface FullAccessRecentReceipt extends RecentScopeReceipt {
  mode: "yolo" | "guarded";
}

export interface ComposerRecentReceipt extends RecentScopeReceipt {
  selection: { modelSelection: ModelSelection; mode: SubmissionMode };
}
let lastReceiptOrder = 0;
export function captureRecentOrder(): number {
  lastReceiptOrder = Math.max(Date.now() * 1000, lastReceiptOrder + 1);
  return lastReceiptOrder;
}

export function prepareComposerRecentReceipt(
  scope: ComposerScope,
  selection: ComposerRecentReceipt["selection"],
): ComposerRecentReceipt {
  return {
    scope: { ...scope },
    selection: JSON.parse(JSON.stringify(selection)),
    order: captureRecentOrder(),
  };
}
export function acceptComposerRecentReceipt(
  receipt: ComposerRecentReceipt | FullAccessRecentReceipt,
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false;
  const submission = "selection" in receipt ? receipt.selection : undefined;
  const selection = modelSelectionSchema.safeParse(submission?.modelSelection);
  const mode = submissionModeSchema.safeParse("mode" in receipt ? receipt.mode : submission?.mode);
  if (
    !mode.success ||
    (submission && (!selection.success || isHighspeedProviderId(selection.data.providerId)))
  )
    return true;
  const key = resolveComposerRecentKey("", undefined, receipt.scope);
  try {
    let previous: { order?: number; modeOrder?: number } | null = null;
    try {
      previous = JSON.parse(storage.getItem(key) ?? "null");
    } catch {
      /* 损坏偏好可被真实接纳替换。 */
    }
    // 回执/查询/快照可能重复到达；持久化顺序让刷新后的旧回执也不能回滚默认配置。
    if (typeof previous?.order === "number" && previous.order >= receipt.order) return true;
    // 授权只推进权限顺序。较早提交的回执仍可补齐模型，但不能撤销较新的授权。
    const updateMode = receipt.order > (previous?.modeOrder ?? previous?.order ?? -1);
    if (!submission && !updateMode) return true;
    storage.setItem(
      key,
      JSON.stringify({
        ...previous,
        ...(submission && selection.success
          ? { modelSelection: selection.data, order: receipt.order }
          : {}),
        ...(updateMode ? { mode: mode.data, modeOrder: receipt.order } : {}),
      }),
    );
    return true;
  } catch (error) {
    logger.warn("[ComposerRecent] 接纳配置交接失败，保留命令恢复线索", error);
    return false;
  }
}

let submissionSequence = 0;
const acceptedSequences = new WeakMap<StorageLike, Map<string, number>>();

function resolveComposerRecentKey(
  workspacePath: string,
  workspaceIdentity?: string,
  scope?: ComposerScope,
): string {
  if (scope) return `zcode-composer-recent:v2:${composerScopeKey(scope)}`;
  const workspaceKey = workspaceIdentity?.trim() || workspacePath;
  return `${COMPOSER_RECENT_KEY_PREFIX}:${workspaceKey}`;
}

export function readComposerRecent(
  workspacePath: string,
  workspaceIdentity?: string,
  storage: StorageLike | null = browserStorage(),
  scope?: ComposerScope,
): ComposerRecent | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(resolveComposerRecentKey(workspacePath, workspaceIdentity, scope));
    if (!raw) return null;
    const record: unknown = JSON.parse(raw);
    if (!record || typeof record !== "object" || Array.isArray(record)) return null;
    // Validate both leaves independently so stale models or bad data never drop valid grants, either way.
    const selection = modelSelectionSchema.safeParse(
      "modelSelection" in record ? record.modelSelection : record,
    );
    const mode = submissionModeSchema.safeParse("mode" in record ? record.mode : undefined);
    // Self-heal (spec 5.1): legacy Recent entries may hold the hidden boost provider from an overwritten payload;
    // the model view reads provider-not-found and the new-draft picker sticks empty. Drop the model per leaf, keep
    // mode, and let the new draft fall back to defaults -- same policy as readSessionModelSelection dropping boost entries.
    const healedSelection =
      selection.success && !isHighspeedProviderId(selection.data.providerId)
        ? selection.data
        : undefined;
    if (!healedSelection && !mode.success) return null;
    return {
      ...(healedSelection ? { modelSelection: healedSelection } : {}),
      ...(mode.success ? { mode: mode.data } : {}),
    };
  } catch {
    return null;
  }
}

/** Captured when the real submission starts; the returned fn runs only after the accepted ACK. */
export function captureComposerRecentSubmission(
  workspacePath: string,
  submission: { readonly modelSelection: ModelSelection; readonly mode: SubmissionMode },
  workspaceIdentity?: string,
  storage: StorageLike | null = browserStorage(),
  scope?: ComposerScope,
): () => void {
  if (!storage) return () => {};
  const key = resolveComposerRecentKey(workspacePath, workspaceIdentity, scope);
  const mode = submissionModeSchema.safeParse(submission.mode);
  const modelSelection = normalizeSparseModelSelection(submission.modelSelection);
  if (modelSelection && isHighspeedProviderId(modelSelection.providerId)) {
    // Guard (spec 5.1): the boost provider is a single-turn identity in no catalog; writing it into Recent
    // seeds new-draft drafts empty. The normal path has SessionPane pass the original Composer choice on boost turns;
    // this only catches callers handing the overwritten payload. Skip without bumping the sequence, keeping the last good entry.
    logger.warn(
      "[ComposerRecent] skipping preference record: submission points at the boost-card provider",
      {
        workspacePath,
        workspaceIdentity,
      },
    );
    return () => {};
  }
  if (!mode.success || !modelSelection) {
    // Recents are a send-time side preference; on bad input drop the record, never block the command.
    logger.warn("[ComposerRecent] Invalid recent submission shape, skipping preference record", {
      workspacePath,
      workspaceIdentity,
    });
    return () => {};
  }
  const sequence = ++submissionSequence;
  const recent = {
    modelSelection,
    mode: mode.data,
  };
  let accepted = acceptedSequences.get(storage);
  if (!accepted) {
    accepted = new Map();
    acceptedSequences.set(storage, accepted);
  }
  return () => {
    // Model-only persistence loses grants after a root migration; both fields must be saved together.
    // Within a renderer take the latest accepted submission by start order so late cross-pane ACKs never
    // rewrite stale preferences; unaccepted candidates never advance the watermark or input queues.
    if (sequence <= (accepted.get(key) ?? 0)) return;
    accepted.set(key, sequence);
    try {
      storage.setItem(key, JSON.stringify(recent));
    } catch (error) {
      // The authoritative send already accepted; a preference write failure must not read as send failure.
      logger.warn("[ComposerRecent] Failed to persist recent submission", {
        workspacePath,
        workspaceIdentity,
        error,
      });
    }
  };
}

export function resolveDraftInitialModelSelection(
  view: ModelSelectionView | null,
  recent: ModelSelection | null,
): { readonly selection: ModelSelection | null; readonly invalidated: boolean } {
  // Before the registry arrives, existing draft intent must not read as stale; keep it verbatim until
  // the same hook receives the view and revalidates semantics.
  if (!view) return { selection: recent, invalidated: false };
  if (recent) {
    const model = findModel(view, recent);
    if (!model) return { selection: null, invalidated: true };
    const reasoning = recent.options?.reasoningLevel;
    if (
      reasoning === undefined ||
      !model.config.optionSpecs.reasoningLevel.values.includes(reasoning)
    ) {
      // Provider and model identity stay while stale tiers clear; the composer shows no generic toast and
      // lets the empty reasoning control demand an explicit new choice.
      return {
        selection: { providerId: recent.providerId, modelId: recent.modelId },
        invalidated: true,
      };
    }
    return { selection: recent, invalidated: false };
  }
  return {
    selection:
      view.preferredSelection && isSelectionInView(view, view.preferredSelection)
        ? view.preferredSelection
        : null,
    invalidated: recent !== null,
  };
}

export function isSelectionInView(view: ModelSelectionView, selection: ModelSelection): boolean {
  const model = findModel(view, selection);
  if (!model) return false;
  const reasoning = selection.options?.reasoningLevel;
  const reasoningSpec = model.config.optionSpecs.reasoningLevel;
  return reasoning !== undefined && reasoningSpec.values.includes(reasoning);
}

/** 选择身份只看 Provider、模型与档位；对象键顺序或附加字段不影响比较。 */
export function isSameModelSelection(
  left: ModelSelection | null | undefined,
  right: ModelSelection | null | undefined,
): boolean {
  return (
    left?.providerId === right?.providerId &&
    left?.modelId === right?.modelId &&
    left?.options?.reasoningLevel === right?.options?.reasoningLevel
  );
}

/**
 * 服务端草稿模型迁移改写 Recent 的唯一入口（docs/chat/draft-model-migration.md）。
 * 存储值仍等于判定时的选择才写入，保留 mode、order、modeOrder；期间被真实发送回执
 * 覆盖时放弃改写，真实发送优先。
 */
export function replaceComposerRecentModelSelection(
  scope: ComposerScope,
  expected: ModelSelection,
  next: ModelSelection,
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false;
  const key = resolveComposerRecentKey("", undefined, scope);
  try {
    const raw = storage.getItem(key);
    const record: unknown = raw ? JSON.parse(raw) : null;
    if (!record || typeof record !== "object" || Array.isArray(record)) return false;
    const wrapped = "modelSelection" in record;
    const current = modelSelectionSchema.safeParse(wrapped ? record.modelSelection : record);
    if (!current.success || !isSameModelSelection(current.data, expected)) return false;
    storage.setItem(
      key,
      JSON.stringify(wrapped ? { ...record, modelSelection: next } : { modelSelection: next }),
    );
    return true;
  } catch (error) {
    logger.lifecycle.warn("[ComposerRecent] 草稿模型迁移改写 Recent 失败", error);
    return false;
  }
}

function findModel(view: ModelSelectionView, selection: ModelSelection) {
  return view.providers
    .find((provider) => provider.providerId === selection.providerId)
    ?.models.find((candidate) => candidate.modelId === selection.modelId);
}

function normalizeSparseModelSelection(selection: ModelSelection): ModelSelection | null {
  const candidate =
    selection && typeof selection === "object" && !Array.isArray(selection) ? selection : null;
  const options = candidate?.options;
  const normalizedOptions =
    options?.reasoningLevel !== undefined ? { reasoningLevel: options.reasoningLevel } : {};
  const parsed = modelSelectionSchema.safeParse({
    providerId: candidate?.providerId,
    modelId: candidate?.modelId,
    ...(Object.keys(normalizedOptions).length > 0 ? { options: normalizedOptions } : {}),
  });
  return parsed.success ? parsed.data : null;
}

function browserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
