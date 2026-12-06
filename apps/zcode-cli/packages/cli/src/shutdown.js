import { takeCoverage } from "node:v8";
const DEFAULT_SHUTDOWN_CLEANUP_TIMEOUT_MS = 2_000;
export const DEFAULT_CLI_CLEANUP_TIMEOUT_MS = 6_000;
const DEFAULT_CLI_EXIT_WATCHDOG_TIMEOUT_MS = 1_000;
const SIGNAL_EXIT_CODES = {
    SIGHUP: 129,
    SIGINT: 130,
    SIGTERM: 143,
};
export function registerCliShutdownHandlers(options) {
    const signalTarget = options.process ?? process;
    const exitProcess = options.exitProcess ?? ((code) => process.exit(code));
    const cleanupTimeoutMs = Math.max(0, Math.trunc(options.cleanupTimeoutMs ?? DEFAULT_SHUTDOWN_CLEANUP_TIMEOUT_MS));
    const signals = shutdownSignals(signalTarget.platform);
    const listeners = [];
    let disposed = false;
    let shuttingDown = false;
    const unregister = () => {
        if (disposed)
            return;
        disposed = true;
        for (const [signal, listener] of listeners) {
            signalTarget.off(signal, listener);
        }
    };
    const shutdown = async (signal) => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        // detached shell processes form their own process group, so parent
        // process shutdown must explicitly close the app before Node exits.
        options.abort?.(signal);
        await runCliCleanupWithTimeout(options.cleanup, cleanupTimeoutMs);
        await flushE2ECoverage();
        unregister();
        exitProcess(exitCodeForSignal(signal));
    };
    for (const signal of signals) {
        const listener = () => {
            void shutdown(signal);
        };
        signalTarget.once(signal, listener);
        listeners.push([signal, listener]);
    }
    return unregister;
}
export async function flushE2ECoverage() {
    if (process.env.ZCODE_E2E_COVERAGE !== "1" || !process.env.NODE_V8_COVERAGE?.trim()) {
        return;
    }
    try {
        // Agent shutdown ends in process.exit, so the SIGTERM path does not reliably trigger
        // NODE_V8_COVERAGE's automatic write-out; flush explicitly in E2E coverage mode only.
        takeCoverage();
        // takeCoverage hands the write to V8 background tasks; an immediate process.exit can sporadically leave only the readiness
        // marker. Coverage mode gets a short flush window; normal CLI shutdown gains no latency.
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    catch {
        // Coverage is a diagnostic artifact; a write failure must not block the CLI's existing exit flow.
    }
}
function shutdownSignals(platform) {
    return platform === "win32" ? ["SIGINT", "SIGTERM"] : ["SIGINT", "SIGTERM", "SIGHUP"];
}
function exitCodeForSignal(signal) {
    return SIGNAL_EXIT_CODES[signal] ?? 1;
}
export async function runCliCleanupWithTimeout(cleanup, timeoutMs) {
    let timeout;
    try {
        const cleanupPromise = Promise.resolve().then(cleanup);
        if (timeoutMs === 0) {
            await cleanupPromise;
            return;
        }
        await Promise.race([
            cleanupPromise,
            new Promise((resolve) => {
                timeout = setTimeout(resolve, timeoutMs);
                timeout.unref?.();
            }),
        ]);
    }
    catch {
        // Shutdown cleanup is best-effort; exiting should not be blocked by a
        // failing adapter close path.
    }
    finally {
        if (timeout)
            clearTimeout(timeout);
    }
}
export function scheduleCliExitWatchdog(options) {
    const exitProcess = options.exitProcess ?? ((code) => process.exit(code));
    const timeoutMs = Math.max(1, Math.trunc(options.timeoutMs ?? DEFAULT_CLI_EXIT_WATCHDOG_TIMEOUT_MS));
    const timer = setTimeout(() => {
        // After a normal run() completes, unknown pipe/socket handles may linger. The watchdog
        // runs only when the event loop is still not drained at the deadline, so it never delays the natural exit path.
        void flushE2ECoverage().finally(() => exitProcess(options.exitCode));
    }, timeoutMs);
    timer.unref?.();
    return () => clearTimeout(timer);
}
