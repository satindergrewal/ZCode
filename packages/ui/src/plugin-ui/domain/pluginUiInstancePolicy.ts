import type {
  ConversationRow,
  ConversationRowsPartition,
  ToolCallRow,
} from "@zcode/shared/zcode-protocol-v4";
import { resolvePluginUiLogicalScope } from "./pluginUiLogicalScope.js";

/** Plugin cards from the last few turns expand by default; older ones collapse. */
export const PLUGIN_UI_AUTO_EXPAND_TURNS = 3;

/** One logical UI: only explicit surfaces or permission-compatible widgetSessionIds share; other calls stand alone. */
export interface PluginUiLogicalInstance {
  key: string;
  /** Current display: newest success (non-isError); the newest row when none succeeded. */
  activeToolCallId: string;
  /** Successes superseded by newer ones; no sandbox, plain records only. */
  supersededToolCallIds: string[];
}

/** Per-row display verdict; the render layer derives collapse and sandbox from it. */
export interface PluginUiRowDisposition {
  key: string;
  superseded: boolean;
  /** Turn within the last PLUGIN_UI_AUTO_EXPAND_TURNS. */
  autoExpand: boolean;
  /** Tool-level openai/widgetShowCodexWidgetInline (display.ui.showInline). */
  forcedInline: boolean;
}

export interface PluginUiInstanceDerivation {
  instances: PluginUiLogicalInstance[];
  byToolCallId: Readonly<Record<string, PluginUiRowDisposition>>;
}

export const EMPTY_PLUGIN_UI_INSTANCE_DERIVATION: PluginUiInstanceDerivation = {
  instances: [],
  byToolCallId: {},
};

function isPluginUiToolRow(row: ConversationRow): row is ToolCallRow {
  return (
    row.kind === "toolCall" && row.display?.kind === "mcp_tool" && row.display.ui !== undefined
  );
}

function isSuccessfulUiRow(row: ToolCallRow): boolean {
  return (
    row.status === "success" &&
    !(row.display?.kind === "mcp_tool" && row.display.ui?.isError === true)
  );
}

/**
 * Pure: derive logical UI instances and per-row verdicts from projection rows (V-a).
 * The key binds source, server, resource, permissions and logical view; within a key the newest success replaces earlier ones,
 * while running/failed/isError rows neither replace nor are replaced (each shows its own state).
 * autoExpand takes the most recent N turns across all rows (turns without plugin cards count too).
 */
export function deriveLogicalUiInstances(
  rows: readonly ConversationRow[],
  options: { autoExpandTurns?: number } = {},
): PluginUiInstanceDerivation {
  // domain avoids Map/Set (module boundary rule): arrays and plain objects only.
  const turnOrder: string[] = [];
  // 流式追加会重复推导整窗；数组 includes 查重会随历史回合数变成平方级开销。
  const seenTurns: Record<string, true | undefined> = Object.create(null);
  for (const row of rows) {
    if (!seenTurns[row.turnId]) {
      seenTurns[row.turnId] = true;
      turnOrder.push(row.turnId);
    }
  }
  const recentTurns = Object.fromEntries(
    turnOrder
      .slice(-(options.autoExpandTurns ?? PLUGIN_UI_AUTO_EXPAND_TURNS))
      .map((id) => [id, true]),
  );
  const groupKeys: string[] = [];
  const groups: Record<string, ToolCallRow[]> = {};
  for (const row of rows) {
    if (!isPluginUiToolRow(row)) continue;
    const display = row.display;
    if (display?.kind !== "mcp_tool" || !display.ui) continue;
    const logical = resolvePluginUiLogicalScope(display.ui, {
      kind: "toolCall",
      toolCallId: row.toolCallId,
    });
    const key = JSON.stringify([
      display.ui.pluginId,
      display.serverName,
      display.ui.resourceUri,
      logical,
    ]);
    const group = groups[key];
    if (group) group.push(row);
    else {
      groups[key] = [row];
      groupKeys.push(key);
    }
  }
  const instances: PluginUiLogicalInstance[] = [];
  const byToolCallId: Record<string, PluginUiRowDisposition> = {};
  for (const key of groupKeys) {
    const group = groups[key]!;
    const successes = group.filter(isSuccessfulUiRow);
    const active = successes.at(-1) ?? group.at(-1)!;
    const superseded = successes.filter((row) => row !== active).map((row) => row.toolCallId);
    const supersededById = Object.fromEntries(superseded.map((id) => [id, true]));
    instances.push({ key, activeToolCallId: active.toolCallId, supersededToolCallIds: superseded });
    for (const row of group) {
      byToolCallId[row.toolCallId] = {
        key,
        superseded: Object.hasOwn(supersededById, row.toolCallId),
        autoExpand: Object.hasOwn(recentTurns, row.turnId),
        forcedInline: row.display?.kind === "mcp_tool" && row.display.ui?.showInline === true,
      };
    }
  }
  return { instances, byToolCallId };
}

function sameRefs<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/**
 * deriveLogicalUiInstances 只读插件 UI 行和全部行的回合顺序。
 *
 * Bug 根因：时间线每帧对整个 rows 重新推导，长会话流式输出时成本随历史长度线性增长。
 * 调用方传入与 rows 对应的「历史 + 尾轮」分区（两段回合不相交，见
 * docs/ui/chat-virtual-scroll.md「每帧派生成本」）：历史段引用不变，且尾轮的回合序列与插件 UI
 * 行引用都不变时，推导输入完全相同，直接复用上一份结果；否则整窗重新推导。
 */
export function createLogicalUiInstancesSelector() {
  let previous: {
    history: readonly ConversationRow[];
    tailTurnIds: string[];
    tailUiRows: ToolCallRow[];
    result: PluginUiInstanceDerivation;
  } | null = null;
  return (
    rows: readonly ConversationRow[],
    partition: ConversationRowsPartition,
  ): PluginUiInstanceDerivation => {
    const tailTurnIds: string[] = [];
    const tailUiRows: ToolCallRow[] = [];
    for (const row of partition.tail) {
      if (!tailTurnIds.includes(row.turnId)) tailTurnIds.push(row.turnId);
      if (isPluginUiToolRow(row)) tailUiRows.push(row);
    }
    if (
      previous?.history === partition.history &&
      sameRefs(previous.tailTurnIds, tailTurnIds) &&
      sameRefs(previous.tailUiRows, tailUiRows)
    ) {
      return previous.result;
    }
    const result = deriveLogicalUiInstances(rows);
    previous = { history: partition.history, tailTurnIds, tailUiRows, result };
    return result;
  };
}
