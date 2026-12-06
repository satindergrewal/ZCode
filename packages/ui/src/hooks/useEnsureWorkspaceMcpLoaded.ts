import { useEffect } from "react";
import { useServices } from "@/hooks/useServices.js";
import { useMcpStore } from "@/store/mcpStore.js";

export function useEnsureWorkspaceMcpLoaded(
  workspaceAbsPath: string,
  workspaceIdentity: string | undefined,
  rpcReady: boolean,
) {
  const services = useServices();

  // 修复说明：这里曾把当前 tab 的 mcpSyncService 设为 store 的全局目录服务，设置页 Scope
  // 选中其他设备时写入仍落到当前 tab 所在设备。现在目录服务随目标一起经
  // ensureLoadedForWorkspace 绑定，不再有全局服务。
  useEffect(() => {
    if (!rpcReady) {
      // On remote tab restore the App first holds a disconnected proxy; reading the MCP
      // directory right away would only swallow the disconnect inside the store and breach
      // the workspace RPC isolation boundary. Wait for real services to register; no
      // caching, no cross-transport replay.
      return;
    }
    void useMcpStore
      .getState()
      .ensureLoadedForWorkspace(workspaceAbsPath, services.mcpSyncService, workspaceIdentity);
  }, [rpcReady, services.mcpSyncService, workspaceAbsPath, workspaceIdentity]);
}
