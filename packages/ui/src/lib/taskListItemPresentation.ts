import type { ZCodeTaskMeta } from "@zcode/shared";
import type { TaskListRowActivity } from "@/v4/taskListRowActivity.js";

// 行根同时承载选择、拖拽和菜单；行内按钮、交互胶囊与工作流运行行有自己的点击语义，
// 双击这些目标不能让重命名弹窗从行根冒泡出来。
const TASK_ROW_RENAME_BLOCKED_SELECTOR = [
  "button",
  "a",
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  "[data-task-row-actions]",
  "[data-task-interaction-badge]",
  "[data-workflow-run-line]",
].join(",");

export function isTaskRowRenameBlockedTarget(target: EventTarget | null): boolean {
  // 非 Element 目标（例如文本节点）不当作整行双击处理，避免误开弹窗。
  if (!(target instanceof Element)) return true;
  return Boolean(target.closest(TASK_ROW_RENAME_BLOCKED_SELECTOR));
}

export function deriveTaskLeadingIndicator(
  task: ZCodeTaskMeta,
  activity: TaskListRowActivity | null,
): "error" | "unread" | "loading" | "none" {
  if (activity?.phase === "error") {
    return "error";
  }

  // Search results or not-yet-hydrated sessions-index can lack the activity sidecar;
  // fall back to the persisted error only -- once sessions-index exists, phase is the live authority.
  if (!activity && task.status === "error") {
    return "error";
  }

  // unread is a tasks-index membership field; the blue dot must read the current
  // query-cache row directly, never the legacy Zustand map -- two unread authorities would fight.
  if (typeof task.unreadAt === "number") {
    return "unread";
  }

  if (activity?.phase === "prewarming" || activity?.phase === "running") {
    return "loading";
  }

  // persisted status=running only means no terminal state arrived before the last save, not that
  // the task is live now. Loading must be proven by the current runtime, or history renders a spinner forever.
  return "none";
}

export function formatTaskRelativeTime(
  timestamp: number,
  intl: {
    formatMessage: (desc: { id: string }, values?: Record<string, string>) => string;
  },
): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return intl.formatMessage({ id: "taskList.justNow" });
  if (minutes < 60) {
    return intl.formatMessage({ id: "taskList.minutesAgo" }, { minutes: String(minutes) });
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return intl.formatMessage({ id: "taskList.hoursAgo" }, { hours: String(hours) });
  }

  const days = Math.floor(hours / 24);
  return intl.formatMessage({ id: "taskList.daysAgo" }, { days: String(days) });
}
