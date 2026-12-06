import type { HookRunResult, Model, TraceContext, TurnState } from "./deps.js";

// Split out of internal-methods.ts to keep that file under the
// 400-line bound (runtime-module-boundary test); the hooks methods form their own section and file.
export interface AgentRuntimeHookMethods {
  runSessionStartHooks(
    source: "startup" | "resume" | "fork" | "clear" | "compact",
    traceContext: TraceContext,
    signal?: AbortSignal,
    model?: Pick<Model, "providerId" | "modelId">,
  ): Promise<HookRunResult>;
  runUserPromptSubmitHooks(
    prompt: string,
    attachments: TurnState["attachments"] | undefined,
    traceContext: TraceContext,
    signal?: AbortSignal,
  ): Promise<HookRunResult>;
  runStopHooks(
    response: string,
    toolCallCount: number,
    traceContext: TraceContext,
    signal?: AbortSignal,
    stopHookActive?: boolean,
  ): Promise<HookRunResult>;
  shouldContinueAfterStopHooks(result: HookRunResult, continuationCount: number): boolean;
}
