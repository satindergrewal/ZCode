import { resolvePluginIconSource } from "@/lib/pluginIconSource.js";
import type { ZCodePluginReferenceCatalogEntry } from "@zcode/shared";
import type { ConversationRowsPartition } from "@zcode/shared/zcode-protocol-v4";
import { memoizeByRows, type ConversationStoreStatus } from "@/v4/conversationProjectionStore.js";

export function isSessionPluginCatalogReady(
  projectionStatus: ConversationStoreStatus,
  sessionId: string | null,
  snapshotSessionId: string | null | undefined,
): boolean {
  return Boolean(projectionStatus === "live" && sessionId && snapshotSessionId === sessionId);
}

export function hasPluginReferenceRows(
  rows: readonly {
    kind: string;
    text?: string;
    display?: { ui?: { pluginId?: string }; kind?: string };
  }[],
): boolean {
  return rows.some(
    (row) =>
      (row.kind === "userInput" && row.text?.includes("(plugin://")) ||
      (row.kind === "toolCall" && Boolean(row.display?.ui?.pluginId)),
  );
}

const pluginReferenceRowsByRows = memoizeByRows(hasPluginReferenceRows);

/**
 * 与 hasPluginReferenceRows(history ++ tail) 结果相同。
 * Bug 根因：SessionPane 每次渲染（流式时每帧）都逐行扫描全部历史；历史段判定按引用缓存后只扫尾轮。
 */
export function hasPluginReferenceRowsInPartition(partition: ConversationRowsPartition): boolean {
  return pluginReferenceRowsByRows(partition.history) || pluginReferenceRowsByRows(partition.tail);
}

/**
 * Display-only projection for sent Plugin chips.
 *
 * Historical messages may rebuild presentation only from the canonical stable ID; misusing workspace
 * authority would show a session data outside its identity boundary once plugins toggle. Thus
 * only an explicit Session authority may build the icon map; everything else fails closed.
 */
export function buildSessionPluginIconMap(
  authority: "session" | "workspace" | null,
  entries: readonly ZCodePluginReferenceCatalogEntry[],
): ReadonlyMap<string, string> {
  if (authority !== "session") {
    return new Map();
  }

  const iconById = new Map<string, string>();
  for (const entry of entries) {
    const icon = resolvePluginIconSource(entry.pluginId, entry.icon);
    if (icon) {
      iconById.set(entry.pluginId, icon);
    }
  }
  return iconById;
}
