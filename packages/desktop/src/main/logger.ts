import { mkdirSync, appendFileSync } from "node:fs";
import { mkdir, appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createLocalTtftLogQueue, formatTimestamp } from "@zcode/shared";
import { cleanupExpiredLogFiles, LOG_RETENTION_DAYS } from "./logRetention.js";
import { getAppConfigDir, maybeThrowInjectedFsFault } from "@zcode/services/node";

function getLogDir() {
  const e2eLogDir =
    process.env.ZCODE_ENV === "test" ? process.env.ZCODE_E2E_RUNTIME_LOG_DIR?.trim() : undefined;
  if (e2eLogDir) {
    return e2eLogDir;
  }
  return join(getAppConfigDir(), "logs");
}

// Ensure the log dir exists at startup.
const LOG_DIR = getLogDir();
mkdirSync(LOG_DIR, { recursive: true });

const logRetentionResult = cleanupExpiredLogFiles(LOG_DIR);
if (logRetentionResult.failedFiles.length > 0) {
  safeConsoleWrite(
    "warn",
    `[log-retention] failed to delete expired logs from ${LOG_DIR}:`,
    logRetentionResult.failedFiles,
    `retentionDays=${LOG_RETENTION_DAYS}`,
  );
}

type LogLevel = "debug" | "info" | "warn" | "error";

let reportedTtftDrops = 0;
const localTtftLogs = createLocalTtftLogQueue(async (entries, dropped) => {
  const files = new Map<string, string>();
  for (const entry of entries) files.set(entry.path, (files.get(entry.path) ?? "") + entry.line);
  for (const [path, contents] of files) {
    await mkdir(dirname(path), { recursive: true });
    maybeThrowInjectedFsFault({ operation: "appendFile", path });
    const loss =
      dropped > reportedTtftDrops
        ? `[ttft] ${JSON.stringify({ event: "ttft.log.dropped", count: dropped })}\n`
        : "";
    await appendFile(path, loss + contents, "utf8");
    reportedTtftDrops = dropped;
  }
});
export async function flushLocalTtftLogs(): Promise<void> {
  await localTtftLogs.flush();
}

function isBrokenPipeError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "EPIPE"
  );
}

function ignoreBrokenPipeStreamError(error: Error): void {
  // WDIO/dev runners may close stdio pipes while main logs are still flushing.
  // Stream errors are async and try/catch around console.log may miss them; swallow EPIPE here.
  if (!isBrokenPipeError(error)) {
    throw error;
  }
}

process.stdout.on("error", ignoreBrokenPipeStreamError);
process.stderr.on("error", ignoreBrokenPipeStreamError);

function safeConsoleWrite(level: LogLevel, ...args: unknown[]): void {
  const consoleFn =
    level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  try {
    consoleFn(...args);
  } catch (error) {
    // After the dev script or parent terminal exits, main's stdio pipes may already be closed.
    // console.* then throws EPIPE; logging must never kill main, and file logging continues.
    if (!isBrokenPipeError(error)) {
      throw error;
    }
  }
}

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function write(level: LogLevel, source: string, ...args: unknown[]) {
  const now = new Date();
  const ts = formatTimestamp(now);
  const pid = process.pid;
  const message = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  const line = `[${ts}] [${level}] [pid:${pid}] [${source}] ${message}\n`;
  const logDir = getLogDir();
  const filePath = join(logDir, `${formatDate(now)}.log`);
  // TTFT 会经过 renderer IPC 和 host relay；只分流专用标记，避免观测同步写盘拖慢被测链路。
  if (message.includes("[ttft] ")) {
    localTtftLogs.enqueue({ path: filePath, line });
    return;
  }
  mkdirSync(logDir, { recursive: true });

  // Mirror to console for dev, stamped with time and PID to match the file format.
  safeConsoleWrite(level, `[${ts}] [pid:${pid}] [${source}]`, ...args);

  try {
    maybeThrowInjectedFsFault({ operation: "appendFile", path: filePath });
    appendFileSync(filePath, line);
  } catch {
    // Write failures must never disturb the app.
  }
}

function writeDedicated(filePrefix: string, level: LogLevel, source: string, ...args: unknown[]) {
  const now = new Date();
  const ts = formatTimestamp(now);
  const pid = process.pid;
  const message = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  const line = `[${ts}] [${level}] [pid:${pid}] [${source}] ${message}\n`;
  const logDir = getLogDir();
  mkdirSync(logDir, { recursive: true });
  // Bugfix: mixing remote-control relay traces into the main log multiplies files quickly and
  // hurts manual triage; split the high-frequency trace into a logs subdirectory to keep main-log
  // browsing and export targeting clean.
  const dedicatedDir = join(logDir, "web-remote-control");
  mkdirSync(dedicatedDir, { recursive: true });
  const filePath = join(dedicatedDir, `${filePrefix}-${formatDate(now)}.log`);

  try {
    maybeThrowInjectedFsFault({ operation: "appendFile", path: filePath });
    appendFileSync(filePath, line);
  } catch {
    // Write failures must never disturb the app.
  }
}

/**
 * Main logger; defaults to ~/.zcode/v2/logs/YYYY-MM-DD.log, with a worker dir for E2E.
 * Console mirroring stays on for dev.
 */
export const logger = {
  // High-frequency browser/CDP protocol details log in dev only, keeping prod volume sub-linear.
  debug: (...args: unknown[]) => {
    if (process.env.NODE_ENV !== "production") {
      write("debug", "main", ...args);
    }
  },
  info: (...args: unknown[]) => write("info", "main", ...args),
  warn: (...args: unknown[]) => write("warn", "main", ...args),
  error: (...args: unknown[]) => write("error", "main", ...args),

  /** Entry for renderer logs relayed over IPC into the same file. */
  fromRenderer: (level: LogLevel, args: unknown[]) => write(level, "renderer", ...args),
};

/**
 * Dedicated log for the web remote-control relay message trace.
 * For high-frequency link debugging only; separate files keep the main log readable.
 */
export const webRemoteControlRelayLogger = {
  info: (...args: unknown[]) =>
    writeDedicated("web-remote-control-relay", "info", "web-remote-control-relay", ...args),
  warn: (...args: unknown[]) =>
    writeDedicated("web-remote-control-relay", "warn", "web-remote-control-relay", ...args),
  error: (...args: unknown[]) =>
    writeDedicated("web-remote-control-relay", "error", "web-remote-control-relay", ...args),
};
