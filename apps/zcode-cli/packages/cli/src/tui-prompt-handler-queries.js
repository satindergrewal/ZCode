import { listAppEffortOptions } from "./command-center/effort-options.js";
export async function readTuiSessionMetadata(app) {
    const modelOptions = (await app.listModels?.()) ?? [];
    return {
        locale: app.getLocale?.(),
        model: app.getModel?.(),
        theme: app.getTheme?.(),
        thoughtLevel: app.getThoughtLevel?.(),
        modelOptions,
        effortOptions: (await listAppEffortOptions(app)) ?? [],
        loginRequired: !modelOptions.some((model) => !model.disabledReason),
    };
}
export const attachTuiAppQueries = (submitPrompt, getApp) => {
    submitPrompt.readSubagents = async (input) => {
        const app = await getApp();
        return (app.readSubagents?.(input) ?? {
            revision: 0,
            childSessionIds: [],
            running: [],
            ended: { total: 0, items: [] },
        });
    };
    submitPrompt.readSubagentTranscript = async (childSessionId) => {
        const app = await getApp();
        if (!app.readSubagentTranscript)
            throw new Error("Subagent transcript is unavailable.");
        return app.readSubagentTranscript(childSessionId);
    };
    submitPrompt.recallPreviousInput = async (skip) => {
        const activeApp = await getApp();
        return (await activeApp.recallPreviousInputHistory?.(skip)) ?? null;
    };
    submitPrompt.getSessionMetadata = async () => {
        const activeApp = await getApp();
        return readTuiSessionMetadata(activeApp);
    };
    submitPrompt.listModelOptions = async () => {
        const activeApp = await getApp();
        return activeApp.listModels?.() ?? [];
    };
    submitPrompt.listEffortOptions = async () => {
        const activeApp = await getApp();
        return (await listAppEffortOptions(activeApp)) ?? [];
    };
    submitPrompt.listMcpServers = async () => {
        const activeApp = await getApp();
        return (await activeApp.listMcpServers?.()) ?? {};
    };
    submitPrompt.listWorkflowRuns = async () => {
        const activeApp = await getApp();
        // Session-level summaries; the server already orders most-recent-update-first and the reader does not re-sort (ruled in the port comment).
        return (await activeApp.listDynamicWorkflowRuns?.({})) ?? [];
    };
    submitPrompt.replayWorkflowRuns = async (input) => {
        const activeApp = await getApp();
        // The same chain as v4 cold materialization: journal -> the same
        // progress payload shape as live -> the mirrored shared reducer.
        return (await activeApp.replayDynamicWorkflowRuns?.(input)) ?? [];
    };
};
