#!/usr/bin/env node
// Apply hand translations: replacements.tsv rows "path<TAB>lineno<TAB>english"
// (path repo-relative; lineno 1-based into the CURRENT on-disk file; text stored/edited trimmed,
// original leading whitespace preserved). Idempotent per batch: run once per batch, then re-scan.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const REPO = '/Users/satinder/Documents/GitHub/ZCode';
const TSV = path.join(REPO, '.zcode/workflow-drafts/replacements.tsv');

const rows = fs
  .readFileSync(TSV, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => {
    const i1 = l.indexOf('\t');
    const i2 = l.indexOf('\t', i1 + 1);
    if (i1 < 0 || i2 < 0) return null;
    const p = l.slice(0, i1)
      .replace(/^apps zcode-cli\//, 'apps/zcode-cli/')
      .replace(/packages bootstrap\//g, 'packages/bootstrap/')
      .replace(/src app (?=[\w.-]+\.ts)/g, 'src/app/')
      .replace(/src app dynamic/g, 'src/app/dynamic');
    return { p, n: Number(l.slice(i1 + 1, i2)), en: l.slice(i2 + 1) };
  })
  .filter(Boolean)
  .filter((r) => !r.p.startsWith('#'));

const byFile = new Map();
for (const r of rows) {
  if (!byFile.has(r.p)) byFile.set(r.p, []);
  byFile.get(r.p).push(r);
}

let applied = 0;
let mismatch = 0;
for (const [p, rs] of byFile) {
  const abs = path.join(REPO, p);
  let lines;
  try {
    lines = fs.readFileSync(abs, 'utf8').split('\n');
  } catch {
    console.log(`SKIP (unreadable path) ${p}`);
    continue;
  }
  for (const { n, en } of rs) {
    if (n < 1 || n > lines.length) {
      console.log(`OUT-OF-RANGE ${p}:${n}`);
      mismatch += 1;
      continue;
    }
    const indent = /^\s*/.exec(lines[n - 1])[0];
    const hadHan = /[\u3400-\u9fff\uf900-\ufaff]/.test(lines[n - 1]);
    if (!hadHan) {
      console.log(`NO-HAN (already applied?) ${p}:${n}`);
      mismatch += 1;
      continue;
    }
    lines[n - 1] = indent + en;
    applied += 1;
  }
  fs.writeFileSync(abs, lines.join('\n'));
}
console.log(`applied ${applied}, problems ${mismatch}, files ${byFile.size}`);
