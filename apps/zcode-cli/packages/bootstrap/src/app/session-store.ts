import { isAbsolute, resolve } from "node:path";
import { SqliteSessionStore } from "@zcode/adapters/storage";
import { resolvePath, type ConfigResult } from "@zcode/adapters/config";
import {
  SESSION_ENTRY_MODEL_SELECTION,
  parseModelSelectionValue,
  type SessionId,
  type SessionStorePort,
  type CollaborationMode,
  type InputHistoryStorePort,
  type LocalSettingStorePort,
  type ProjectId,
} from "@zcode/contracts";
import type { ModelSelection } from "@zcode/provider";
import { isHighspeedProviderId } from "@zcode/shared";
import { StartupTimer } from "../startup-logging.js";

export function isClosableSessionStore(
  store: SessionStorePort,
): store is SessionStorePort & { close(): void } {
  return "close" in store && typeof store.close === "function";
}

export function asInputHistoryStore(store: SessionStorePort): InputHistoryStorePort | undefined {
  const candidate = store as Partial<InputHistoryStorePort>;
  return typeof candidate.recordInputHistory === "function" &&
    typeof candidate.recallPreviousInputHistory === "function"
    ? (store as SessionStorePort & InputHistoryStorePort)
    : undefined;
}

export function asLocalSettingStore(store: SessionStorePort): LocalSettingStorePort | undefined {
  const candidate = store as Partial<LocalSettingStorePort>;
  return typeof candidate.getProjectPermissionMode === "function" &&
    typeof candidate.saveProjectPermissionMode === "function"
    ? (store as SessionStorePort & LocalSettingStorePort)
    : undefined;
}

export function readProjectPermissionMode(
  store: LocalSettingStorePort | undefined,
  projectID: ProjectId,
): CollaborationMode | undefined {
  if (!store) return undefined;
  const mode = store.getProjectPermissionMode(projectID);
  return isPromiseLike(mode) ? undefined : (mode ?? undefined);
}

/** Reads the session's own most recent explicit choice; on restore it outranks the Environment default. */
export async function readSessionModelSelection(
  store: Pick<SessionStorePort, "sessionEntries">,
  sessionID: SessionId,
): Promise<ModelSelection | undefined> {
  if (!store.sessionEntries) return undefined;
  const entries = await store.sessionEntries({
    sessionID,
    type: SESSION_ENTRY_MODEL_SELECTION,
  });
  const data = entries.at(-1)?.data;
  const complete = parseModelSelectionValue(data);
  if (complete) return residentModelSelection(complete);
  // A reasoning model-type error must not erase the recoverable current model identity; read only the new fields,
  // with no backfill from legacy thoughtLevel/messages/defaults. The Registry still validates strictly before execution.
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const current = data as Record<string, unknown>;
    return residentModelSelection(
      parseModelSelectionValue({ providerId: current.providerId, modelId: current.modelId }),
    );
  }
  return undefined;
}

/**
 * Speed-up-card providers are `selectionScope=execution` single-turn identities and must never become the session's resident
 // choice (highspeed-card-spec 5.1). Legacy forks wrote the fork-point message's speed-up selection into the child's
 // model_selection entry; restored that way, such sessions sit resident on a credential-less hidden provider absent from the model list,
 // projected via restoredModelSelection into UI selected-state and contextWindow. Drop it on read,
 // back to unbound rather than borrowing the default model (restore semantics in runtime-config's initialModelSelection);
 // the user reselects, keeping the hidden identity from spreading through storage and projection.
 */
function residentModelSelection(selection: ModelSelection | undefined): ModelSelection | undefined {
  if (!selection) return undefined;
  return isHighspeedProviderId(selection.providerId) ? undefined : selection;
}

export function closeSessionStore(store: SqliteSessionStore): void {
  store.close();
}

export async function openStartupSessionStore(
  configResult: ConfigResult,
  startupTimer: StartupTimer,
): Promise<SqliteSessionStore> {
  const dbPath = getSessionDbPath(configResult);
  startupTimer.start("ZCode SQLite migration started", {
    context: { dbPath },
    event: "bootstrap.app.startup.sqlite_migration.started",
    stage: "migrate_session_db",
  });
  const store = await SqliteSessionStore.openStartup(
    { dbPath },
    {
      onProgress: async (progress) => {
        startupTimer.mark("SQLite startup state", {
          event: "bootstrap.app.startup.storage_state",
          stage: "migrate_session_db",
          context: { ...progress },
        });
      },
    },
  );
  startupTimer.mark("ZCode SQLite migration completed", {
    context: { dbPath },
    event: "bootstrap.app.startup.sqlite_migration.completed",
    stage: "migrate_session_db",
  });
  return store;
}

export async function openStartupZCodeProtocolSessionStore(
  configResult: ConfigResult,
  startupTimer: StartupTimer,
): Promise<SqliteSessionStore> {
  const dbPath = getSessionDbPath(configResult);
  startupTimer.start("ZCode Protocol SQLite migration started", {
    context: { dbPath },
    event: "zcode_protocol.startup.sqlite_migration.started",
    stage: "migrate_session_db",
  });
  const store = await SqliteSessionStore.openStartup({ dbPath });
  startupTimer.mark("ZCode Protocol SQLite migration completed", {
    context: { dbPath },
    event: "zcode_protocol.startup.sqlite_migration.completed",
    stage: "migrate_session_db",
  });
  return store;
}

export function getSessionDbPath(configResult: ConfigResult, workingDirectory?: string): string {
  const configured = configResult.config.storage.sessionDbPath;
  // The storage worker must not chdir; pass the real business cwd so relative paths match the normal Agent.
  if (workingDirectory && !isAbsolute(configured) && !configured.startsWith("~/"))
    return resolve(workingDirectory, configured);
  return resolvePath(configured);
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}
