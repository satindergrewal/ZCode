import { useCallback } from "react";
import type { OpenInEditorRemoteTarget } from "@zcode/shared";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { getContainingDirectoryPath } from "@/lib/path.js";
import { logger } from "@/logger.js";
import { getSystemFileLocatorEditorId } from "@/workspace-file-tree/helpers.js";

interface FileContextActionOptions {
  canOpenLocalFileManager?: boolean;
  isRemoteWorkspace?: boolean;
  remoteTarget?: OpenInEditorRemoteTarget;
  workspaceIdentity?: string;
  openFailedMessage?: string;
}

interface FileContextActionTarget {
  path: string;
  relativePath?: string;
  deleted?: boolean;
  kind?: "file" | "directory";
}

function resolveFileManagerOpenPath(target: FileContextActionTarget): string {
  if (target.kind === "directory") {
    return target.path;
  }

  // Interaction semantic: the review pane's "reveal in file manager" returns to the file's
  // directory. Never hand a file path to the OS directly, or some platforms open the
  // default app instead of the folder.
  return getContainingDirectoryPath(target.path) ?? target.path;
}

export function useFileContextActions(options: FileContextActionOptions = {}) {
  const platform = usePlatform();
  const { intl } = useZCodeIntl();
  const canOpenLocalFileManager = Boolean(options.canOpenLocalFileManager);
  const isRemoteWorkspace = Boolean(options.isRemoteWorkspace);
  const remoteTarget = options.remoteTarget;
  const workspaceIdentity = options.workspaceIdentity;
  const openFailedMessage =
    options.openFailedMessage ?? intl.formatMessage({ id: "appHeader.openInFileManagerFailed" });

  const canRevealInFileManager = useCallback(
    (target: FileContextActionTarget) =>
      canOpenLocalFileManager &&
      !target.deleted &&
      (!isRemoteWorkspace || remoteTarget?.kind === "wsl"),
    [canOpenLocalFileManager, isRemoteWorkspace, remoteTarget?.kind],
  );

  const copyPathText = useCallback(async (path: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      logger.warn("[FileContextActions] failed to copy file path", {
        path,
        error: "clipboard-unavailable",
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(path);
      logger.info("[FileContextActions] file path copied", { path });
    } catch (error) {
      logger.warn("[FileContextActions] failed to copy file path", {
        path,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }, []);
  const copyPath = useCallback(
    (target: FileContextActionTarget) => copyPathText(target.path),
    [copyPathText],
  );
  const copyAbsolutePath = copyPath;
  const copyRelativePath = useCallback(
    (target: FileContextActionTarget) => copyPathText(target.relativePath ?? target.path),
    [copyPathText],
  );

  const revealInFileManager = useCallback(
    async (target: FileContextActionTarget) => {
      if (!canRevealInFileManager(target)) {
        return;
      }

      const openPath = resolveFileManagerOpenPath(target);
      // The review pane used to disable every remote workspace; blanket-enabling it would
      // hand WSL Linux paths to the native file manager. Only an exactly-resolved WSL
      // target goes through Explorer, keeping this entry's "reveal containing folder"
      // semantic — main converts to UNC at the platform boundary.
      const result =
        remoteTarget?.kind === "wsl"
          ? await platform.openInEditor("explorer", openPath, {
              pathKind: "directory",
              remoteTarget,
              workspaceIdentity,
            })
          : await platform.openInFileManager(openPath);
      if (result.success) {
        return;
      }
      logger.warn("[FileContextActions] failed to reveal entry in file manager", {
        path: target.path,
        openPath,
        error: result.error ?? "unknown-error",
      });
      toast(openFailedMessage);
    },
    [canRevealInFileManager, openFailedMessage, platform, remoteTarget, workspaceIdentity],
  );

  // 打开下拉的定位项要“直达文件”：macOS Finder / Windows 资源管理器打开所在目录并选中该文件。
  // 复用 openInEditor 的 finder / explorer 分支（本机走 shell.showItemInFolder，WSL 走 UNC + /select），
  // 不新增 IPC；没有系统定位能力的平台或定位失败时，回退到只打开所在目录。
  const revealFileInFileManager = useCallback(
    async (target: FileContextActionTarget) => {
      if (!canRevealInFileManager(target)) {
        return;
      }
      const locatorId = remoteTarget?.kind === "wsl" ? "explorer" : getSystemFileLocatorEditorId();
      if (!locatorId || target.kind === "directory") {
        await revealInFileManager(target);
        return;
      }
      const result = await platform.openInEditor(locatorId, target.path, {
        pathKind: "file",
        ...(remoteTarget?.kind === "wsl" ? { remoteTarget, workspaceIdentity } : {}),
      });
      if (result.success) {
        return;
      }
      logger.warn("[FileContextActions] 定位并选中文件失败，回退到打开所在目录", {
        path: target.path,
        locatorId,
        error: result.error ?? "unknown-error",
      });
      await revealInFileManager(target);
    },
    [canRevealInFileManager, platform, remoteTarget, revealInFileManager, workspaceIdentity],
  );

  return {
    canRevealInFileManager,
    copyAbsolutePath,
    copyPath,
    copyRelativePath,
    revealFileInFileManager,
    revealInFileManager,
  };
}
