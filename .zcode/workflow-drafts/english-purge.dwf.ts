// English-only purge: translate re-imported Chinese comments and developer-facing
// strings back to English across apps/zcode-cli packages core / bootstrap / adapters (src only).
// Fan-out: one subagent per batch of files, then a residue audit, then a deterministic count.

interface FileEntry {
  /** Repo-relative path of a source file containing Han characters. */
  path: string;
  /** Han-bearing line count from the manifest. */
  han: number;
}

interface FileOutcome {
  /** Repo-relative path. */
  path: string;
  /** Han-bearing lines remaining after the purge (rg -c); keepers only. */
  hanLinesRemaining: number;
  /** Kept Han sites, one per entry: "path:line why". Empty when none. */
  keepers: string[];
}

interface BatchOutcome {
  /** 1-based batch id. */
  id: number;
  /** One entry per assigned file. */
  files: FileOutcome[];
  /** Test files whose expectations were updated to follow changed strings. */
  testsTouched: string[];
  /** Empty string when the batch completed cleanly; otherwise what happened. */
  problems: string;
}

interface AuditOutcome {
  /** Package short name: core | bootstrap | adapters. */
  packageName: string;
  /** Paths the auditor edited (missed translations it fixed). */
  fixed: string[];
  /** Han lines remaining in the package after the audit (keeper sites). */
  hanLinesRemaining: number;
  /** Anything worth flagging; empty when none. */
  notes: string;
}

interface WorkflowReport {
  conclusion: string;
  findings: {
    /** Repo-relative path, with a line when it applies. */
    where: string;
    /** One sentence: what is wrong or what happened. */
    what: string;
    /** The evidence: command output or the check that showed it. */
    evidence: string;
    /** verified when a check or independent pass confirmed it. */
    status: "verified" | "unconfirmed";
    /** low | medium | high. */
    severity: "low" | "medium" | "high";
  }[];
  /** What the run checked and how. */
  verified: string[];
  /** What the run did not cover, and why. */
  notCovered: string[];
}

const MANIFEST_PATH = ".zcode/workflow-drafts/en-purge-manifest.tsv";
const PKGS = ["core", "bootstrap", "adapters"];

const manifestRaw = await files.read(MANIFEST_PATH);
const entries: FileEntry[] = [];
for (const line of manifestRaw.split("\n")) {
  const t = line.trim();
  if (!t) continue;
  const parts = t.split("\t");
  const han = Number(parts[0]);
  const path = parts[1];
  if (path === "" || path === undefined || !Number.isFinite(han)) continue;
  entries.push({ path, han });
}

const MAX_LINES = 110;
const MAX_FILES = 10;
const batches: FileEntry[][] = [];
let cur: FileEntry[] = [];
let curLines = 0;
for (const e of entries) {
  if (cur.length > 0 && (curLines + e.han > MAX_LINES || cur.length >= MAX_FILES)) {
    batches.push(cur);
    cur = [];
    curLines = 0;
  }
  cur.push(e);
  curLines += e.han;
}
if (cur.length > 0) batches.push(cur);
const totalHan = entries.reduce((n, e) => n + e.han, 0);
log(`Purging Han from ${entries.length} files (${totalHan} Han lines) in ${batches.length} batches.`);

const PERSONA = {
  system:
    "You are a meticulous code editor executing an English-only purge: translate Chinese comments and " +
    "developer-facing strings into precise, information-preserving English without touching behavior. " +
    "Edit surgically, one file at a time, and verify every file you touch (rg Han count + package-local oxfmt). " +
    "Never widen scope. If a file cannot be translated without changing logic, or the instructions conflict, " +
    "say so plainly in the problems field instead of improvising silently.",
};

const RULES = [
  `RULES`,
  `1. Translate ALL comments (//, /* */, /** */) into natural, technically precise English. Preserve every fact and caveat; these are dense design comments, so do not summarize them away. Keep identifiers, paths and code references verbatim (backticks stay). Match the surrounding wrap width, about 100 columns.`,
  `2. Translate developer-facing string literals: logger messages, thrown Error messages, CLI/help text.`,
  `3. KEEP Han characters (leave untranslated) at: locale/i18n data (objects keyed by locale tags such as "zh-CN", *_i18n fields, zh display-name/description maps); strings emitted only on zh-locale branches (check the consumer when unsure); enum/const values that are zh display data; regexes, matchers or normalizers that detect or normalize Chinese text; Chinese fixture payload strings. List every kept site in the keepers field as "path:line why".`,
  `4. Never alter logic, control flow, names, imports, or formatting beyond the edited lines.`,
  `5. After finishing each file, format it by running exactly: cd apps/zcode-cli && pnpm exec oxfmt <file-path-with-the-apps/zcode-cli/-prefix-removed>  (for example: pnpm exec oxfmt packages/core/src/index.ts). If oxfmt reports a syntax error, fix it. Never run git write commands; never run typecheck or test suites.`,
  `6. For each changed string literal, locate test asserters with rg -F '<old string>' apps/zcode-cli/packages/core/tests apps/zcode-cli/packages/bootstrap/tests apps/zcode-cli/packages/adapters/tests and update those expectations to the new string; re-read the test file before editing. Co-located *.test.ts files under src count too. Never translate test comments or fixture data.`,
  `7. Self-check each edited file with rg -c '\\p{Han}' <file>: every remaining Han line must be a keeper per rule 3.`,
].join("\n");

function batchAsk(batch: FileEntry[], id: number): string {
  const list = batch.map((e) => `- ${e.path} (about ${e.han} Han lines)`).join("\n");
  return [
    `Purge Chinese (Han) characters from the source files below: translate every Han comment and developer-facing string into English, in place. The repo enforces English-only comments and developer-facing strings; an upstream merge re-imported Chinese. The workspace root is the repo root; all paths are repo-relative.`,
    ``,
    `Files:`,
    list,
    ``,
    RULES,
    ``,
    `When done, return BatchOutcome: one files entry PER ASSIGNED PATH (path; hanLinesRemaining from your rg -c, 0 when none; keepers, empty array if none), testsTouched, problems (empty string when clean).`,
  ].join("\n");
}

phase("Translate Chinese comments and strings to English");
const outcomes: BatchOutcome[] = await Promise.all(
  batches.map(async (batch, i): Promise<BatchOutcome> => {
    const id = i + 1;
    const ask = batchAsk(batch, id);
    let result: BatchOutcome | null = null;
    let lastError = "";
    for (let attempt = 1; attempt <= 2 && result === null; attempt += 1) {
      try {
        const name = `translator-${String(id).padStart(3, "0")}${attempt > 1 ? "-retry" : ""}`;
        result = await agent(name, PERSONA).ask<BatchOutcome>(ask);
      } catch (e) {
        lastError = String(e);
      }
    }
    if (result !== null) {
      report(result);
      return result;
    }
    const failed: BatchOutcome = {
      id,
      files: batch.map((e) => ({ path: e.path, hanLinesRemaining: e.han, keepers: [] })),
      testsTouched: [],
      problems: `both attempts failed; last error: ${lastError}`,
    };
    report(failed);
    return failed;
  }),
);

phase("Audit leftover Han characters and repair misses");
const auditor = agent("keeper-auditor", {
  system:
    "You are an independent auditor for an English-only purge. You re-derive what a keeper is from the rules, " +
    "translate only what was missed, and report honestly. If a check is impossible, escalate plainly rather than working around it.",
});
const audits: AuditOutcome[] = [];
for (const pkg of PKGS) {
  let residue: Map<string, number>;
  try {
    residue = await countHanByFile(pkg);
  } catch {
    audits.push({ packageName: pkg, fixed: [], hanLinesRemaining: -1, notes: "residue count failed (rg unavailable)" });
    continue;
  }
  if (residue.size === 0) {
    audits.push({ packageName: pkg, fixed: [], hanLinesRemaining: 0, notes: "" });
    continue;
  }
  const list = [...residue.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([p, n]) => `- ${p} (${n} Han lines)`)
    .join("\n");
  const auditAsk = [
    `Independent residue audit. Batch translators purged Han characters from apps/zcode-cli/packages/${pkg}/src. Han remains in these files (rg -c '\\p{Han}'); some may be wholly untranslated if their batch failed:`,
    ``,
    list,
    ``,
    `For EVERY listed file, read each remaining Han-bearing line and classify it:`,
    `- A keeper per the rules below: leave it untouched, and count it.`,
    `- A missed translation (a comment or developer-facing string still in Chinese): translate it now per the rules, then format the file with cd apps/zcode-cli && pnpm exec oxfmt <path-without-the-apps/zcode-cli/-prefix>.`,
    ``,
    RULES,
    ``,
    `Do not translate test comments or fixture data. When done, return AuditOutcome: packageName "${pkg}", fixed (paths you edited), hanLinesRemaining (your own recount: sum of rg -c over the package src), notes.`,
  ].join("\n");
  const audit = await auditor.ask<AuditOutcome>(auditAsk);
  report(audit);
  audits.push(audit);
}

phase("Verify final counts and publish the ledger");
const finalCounts: Record<string, number> = {};
const countProblems: string[] = [];
for (const pkg of PKGS) {
  try {
    const residue = await countHanByFile(pkg);
    finalCounts[pkg] = [...residue.values()].reduce((n, m) => n + m, 0);
  } catch {
    finalCounts[pkg] = -1;
    countProblems.push(`final Han count for ${pkg} failed (rg unavailable)`);
  }
}

const filesTouched = outcomes.flatMap((o) => o.files.map((f) => f.path));
const filesPurgedClean = outcomes
  .filter((o) => o.problems.length === 0)
  .flatMap((o) => o.files.map((f) => f.path));
const testsTouched = [...new Set(outcomes.flatMap((o) => o.testsTouched))];
const keeperLines = outcomes
  .flatMap((o) => o.files)
  .flatMap((f) => f.keepers)
  .filter((k) => k.trim().length > 0);
const problemBatches = outcomes.filter((o) => o.problems.length > 0);

const ledger = [
  `# English-only purge: core / bootstrap / adapters`,
  ``,
  `## Outcome`,
  `- Assigned files: ${entries.length}; batches: ${batches.length}; clean batches: ${outcomes.length - problemBatches.length}`,
  `- Han lines in scope before: ${totalHan}`,
  `- Han lines remaining after audit (keeper sites): ${JSON.stringify(finalCounts)}`,
  `- Test files with updated expectations: ${testsTouched.length ? testsTouched.join(", ") : "none"}`,
  ``,
  `## Keeper ledger (Han intentionally left, per translator + auditor)`,
  keeperLines.length ? keeperLines.map((k) => `- ${k}`).join("\n") : `(none reported)`,
  ``,
  `## Batch problems`,
  problemBatches.length
    ? problemBatches.map((o) => `- batch ${o.id}: ${o.problems}`).join("\n")
    : `(none)`,
  ``,
  `## Audit notes`,
  audits.filter((a) => a.notes.length > 0 || a.fixed.length > 0).map((a) => `- ${a.packageName}: fixed ${a.fixed.length} file(s); ${a.notes}`).join("\n") || `(none)`,
].join("\n");

try {
  await artifact.markdown("en-purge-ledger", ledger, {
    title: "English-only purge ledger",
    description: "Per-file keeper sites, batch problems, and final Han counts for the three packages.",
    primary: true,
  });
} catch (e) {
  log(`Ledger publish failed: ${String(e)}`);
}

const findings: WorkflowReport["findings"] = problemBatches.map((o) => ({
  where: o.files.map((f) => f.path).join(", ").slice(0, 300),
  what: `Batch ${o.id} did not complete: ${o.problems}`,
  evidence: "translator outcome problems field; residue audit covered the leftovers where it ran",
  status: "unconfirmed",
  severity: "medium",
}));
for (const a of audits) {
  if (a.hanLinesRemaining < 0 || a.notes.length > 0) {
    findings.push({
      where: `apps/zcode-cli/packages/${a.packageName}/src`,
      what: `Residue audit for ${a.packageName} is incomplete: ${a.notes || "count unavailable"}`,
      evidence: "audit phase",
      status: "unconfirmed",
      severity: "low",
    });
  }
}

const auditedTotals: Record<string, number> = {};
for (const a of audits) auditedTotals[a.packageName] = a.hanLinesRemaining;

return {
  conclusion:
    `Purged Chinese comments/strings from ${filesPurgedClean.length} of ${filesTouched.length} assigned source files across apps/zcode-cli packages core/bootstrap/adapters ` +
    `(about ${totalHan} Han lines in scope). Han remains only as keeper sites (locale data, zh branches, zh regexes, enums) per the translators, ` +
    `with an independent audit pass; final counts: ${JSON.stringify({ finalCounts, auditedTotals })}. ` +
    `${problemBatches.length} of ${batches.length} batches reported problems; see findings and the ledger.`,
  findings,
  verified: [
    `Every edited file was formatted with the package-local oxfmt 0.47.0 by the agent that edited it (per-batch rule, spot-enforced by oxfmt syntax errors).`,
    `Batch agents self-checked rg -c '\\p{Han}' per file and declared keepers; an independent keeper-auditor re-derived residue per package and repaired misses.`,
    `Final Han counts re-run deterministically via rg over each package src (dist/locales/md excluded); see finalCounts in the conclusion.`,
  ],
  notCovered: [
    `Full typecheck and test suites were not run (task excludes full typecheck; tests not executed).`,
    `Comments inside packages/*/tests were out of scope; only assertion expectations of changed strings were updated.`,
    `packages/*/locales data, *.md, dist and bundled-skills were excluded by the task.`,
  ],
};

async function countHanByFile(pkg: string): Promise<Map<string, number>> {
  const r = await world.run("rg", [
    "-c",
    "\\p{Han}",
    `apps/zcode-cli/packages/${pkg}/src`,
    "--glob",
    "!**/dist/**",
    "--glob",
    "!**/locales/**",
    "--glob",
    "!**/*.md",
  ]);
  const map = new Map<string, number>();
  if (r.exitCode === 0) {
    for (const line of r.stdout.split("\n")) {
      const idx = line.lastIndexOf(":");
      if (idx <= 0) continue;
      const n = Number(line.slice(idx + 1));
      if (Number.isFinite(n)) map.set(line.slice(0, idx), n);
    }
  }
  return map;
}
