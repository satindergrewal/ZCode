import { createInterface } from "node:readline";
/**
 * CLI dependency name -> bootstrap export name. Tests inject fakes by dependency name; production lazy-loads bootstrap by export name,
 * so light commands such as zcode plugins list never pull the whole bootstrap graph upfront.
 */
export const BOOTSTRAP_EXPORTS = {
    addMarketplace: "addZCodePluginMarketplace",
    getPluginsOverview: "getZCodePluginsOverview",
    installPlugin: "installZCodeMarketplacePlugin",
    listPlugins: "listZCodePlugins",
    removeMarketplace: "removeZCodePluginMarketplace",
    setPluginEnabled: "setZCodePluginEnabled",
    uninstallPlugin: "uninstallZCodeMarketplacePlugin",
    updateMarketplace: "updateZCodePluginMarketplace",
    updatePlugin: "updateZCodeMarketplacePlugin",
    validatePluginPath: "validateZCodePluginPath",
};
/** Argument usage error: the caller prints message + usage and exits 1. */
export class PluginsUsageError extends Error {
}
export function requireOne(rest) {
    const [value] = rest;
    if (rest.length !== 1 || !value || value.trim().length === 0)
        throw new PluginsUsageError();
    return value.trim();
}
export async function resolveDep(deps, key) {
    const override = deps[key];
    if (override)
        return override;
    const bootstrap = deps.loadBootstrapModule ?? (() => import("@zcode/bootstrap"));
    return (await bootstrap())[BOOTSTRAP_EXPORTS[key]];
}
export function baseOptions(deps) {
    return {
        env: deps.env ?? process.env,
        logger: deps.logger,
        projectConfigPath: deps.projectConfigPath,
        skipUserConfig: deps.skipUserConfig,
        userConfigPath: deps.userConfigPath,
        workingDirectory: (deps.cwd ?? process.cwd)(),
    };
}
export function resolveScope(value) {
    if (value === undefined)
        return undefined;
    if (value === "user")
        return "user";
    if (value === "project")
        return "workspace";
    if (value === "local") {
        throw new PluginsUsageError("Scope 'local' is not supported by zcode. Use: user, project");
    }
    throw new PluginsUsageError(`Invalid scope '${value}'. Use: user, project`);
}
export function splitPluginIdentifier(value) {
    const at = value.lastIndexOf("@");
    if (at <= 0 || at === value.length - 1)
        return { name: value };
    return { name: value.slice(0, at), marketplace: value.slice(at + 1) };
}
export function hasErrors(diagnostics) {
    return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}
/** A bare name passes only on a unique match among loaded plugins (builtin + installed); ambiguous names require @marketplace. */
export async function resolveLoadedPluginId(deps, identifier) {
    if (splitPluginIdentifier(identifier).marketplace)
        return identifier;
    const outcome = await (await resolveDep(deps, "listPlugins"))(baseOptions(deps));
    const matches = outcome.plugins.filter((plugin) => plugin.name === identifier);
    if (matches.length === 1 && matches[0])
        return matches[0].id;
    if (matches.length > 1)
        throw ambiguousPluginError(matches.map((plugin) => plugin.id));
    throw new Error(`Plugin not found: ${identifier}`);
}
export function ambiguousPluginError(ids) {
    return new Error(`Plugin name is ambiguous, use <plugin>@<marketplace>: ${ids.join(", ")}`);
}
export function confirmUninstall(ctx, pluginId) {
    return new Promise((resolvePrompt) => {
        const rl = createInterface({ input: ctx.stdin, output: ctx.stdout });
        rl.question(`Uninstall ${pluginId}? [y/N] `, (answer) => {
            rl.close();
            resolvePrompt(/^y(es)?$/i.test(answer.trim()));
        });
    });
}
export function reportPluginsError(ctx, options, error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.stderr.write(`Error: ${message}\n`);
    if (options.verbose && error instanceof Error && error.stack) {
        ctx.stderr.write(`${error.stack}\n`);
    }
    return 1;
}
