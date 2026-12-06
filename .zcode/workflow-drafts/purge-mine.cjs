#!/usr/bin/env node
// Mine zh->en comment pairs from previous English-only purge commits, then report
// how many Han comment lines in the CURRENT tree can be restored from them.
// Usage: node purge-mine.cjs            (dry-run stats)
//        node purge-mine.cjs --apply    (rewrite files in place, comment lines only)
'use strict';
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REPO = '/Users/satinder/Documents/GitHub/ZCode';
const OUT = path.join(REPO, '.zcode/workflow-drafts');
const COMMITS = ['903940e6', 'a61a2193', '9d121009', 'addf8090']; // last = biggest, wins conflicts
const SCOPE = [
  'apps/zcode-cli/packages/core',
  'apps/zcode-cli/packages/bootstrap',
  'apps/zcode-cli/packages/adapters',
];
const HAN = /[\u3400-\u9fff\uf900-\ufaff]/; // CJK unified + compat; enough for comments
const APPLY = process.argv.includes('--apply');

function sh(cmd) {
  return execSync(cmd, { cwd: REPO, maxBuffer: 512 * 1024 * 1024, encoding: 'utf8' });
}

// key: trimmed zh line; value: { en, n }
function addPair(map, zh, en) {
  if (!zh || !en || !HAN.test(zh) || HAN.test(en)) return;
  const prev = map.get(zh);
  if (prev && prev.en === en) {
    prev.n += 1;
    return;
  }
  if (!prev) {
    map.set(zh, { en, n: 1 });
    return;
  }
  // conflict: keep the more frequent, tie-break by later commit (processed last)
  prev.n += 1;
  map.set(zh, prev);
}

function mineCommit(hash, commentPairs, stringPairs) {
  const diff = sh(`git diff ${hash}^ ${hash} --unified=0 -- ${SCOPE.map((p) => `"${p}"`).join(' ')}`);
  let file = null;
  let minus = [];
  let plus = [];
  const flush = () => {
    if (file && minus.length === plus.length && minus.length > 0) {
      for (let i = 0; i < minus.length; i += 1) {
        const m = minus[i].trim();
        const p = plus[i].trim();
        if (!m || !p) continue;
        const isComment = /^(\/\/|\/\*|\*)/.test(m) && /^(\/\/|\/\*|\*)/.test(p);
        if (isComment) addPair(commentPairs, m, p);
        else addPair(stringPairs, m, p);
      }
    }
    minus = [];
    plus = [];
  };
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      flush();
      file = line.slice(6);
      continue;
    }
    if (line.startsWith('diff --git') || line.startsWith('--- ') || line.startsWith('index ')) continue;
    if (line.startsWith('@@')) {
      flush();
      continue;
    }
    if (line.startsWith('-')) minus.push(line.slice(1));
    else if (line.startsWith('+')) plus.push(line.slice(1));
  }
  flush();
}

const commentPairs = new Map();
const stringPairs = new Map();
for (const c of COMMITS) {
  try {
    mineCommit(c, commentPairs, stringPairs);
  } catch (e) {
    console.error(`commit ${c} failed: ${e.message}`);
  }
}

// manifest of current src files with Han
const manifest = fs
  .readFileSync(path.join(OUT, 'en-purge-manifest.tsv'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => {
    const [n, p] = l.split('\t');
    return { han: Number(n), path: p };
 });

let totalHan = 0;
let matchedComment = 0;
let matchedString = 0;
const perFile = [];
const changes = [];
for (const { path: rel } of manifest) {
  const abs = path.join(REPO, rel);
  const src = fs.readFileSync(abs, 'utf8');
  const lines = src.split('\n');
  let cHit = 0;
  let sHit = 0;
  const out = lines.map((line) => {
    if (!HAN.test(line)) return line;
    const indent = /^\s*/.exec(line)[0];
    const t = line.trim();
    const isCommentLine = /^(\/\/|\/\*|\*)/.test(t);
    if (isCommentLine && commentPairs.has(t)) {
      const { en } = commentPairs.get(t);
      cHit += 1;
      changes.push({ path: rel, from: t, to: en });
      return indent + en;
    }
    if (!isCommentLine && stringPairs.has(t)) {
      const { en } = stringPairs.get(t);
      sHit += 1;
      changes.push({ path: rel, from: t, to: en });
      return indent + en;
    }
    return line;
  });
  totalHan += 1; // count lines; refine below
  matchedComment += cHit;
  matchedString += sHit;
  if (cHit + sHit > 0) perFile.push(`${rel}: ${cHit} comment + ${sHit} string lines restorable`);
  if (APPLY && (cHit + sHit > 0)) {
    fs.writeFileSync(abs, out.join('\n'));
  }
}

console.log(`comment pairs: ${commentPairs.size}, string pairs: ${stringPairs.size}`);
console.log(`files scanned: ${manifest.length}`);
console.log(`restorable comment lines: ${matchedComment}`);
console.log(`restorable string lines: ${matchedString}`);
console.log(`han lines in files: ${manifest.reduce((n, x) => n + x.han, 0)}`);

// residue preview: matched vs total per file, worst offenders last
const residue = manifest
  .map(({ han, path: p }) => {
    const entry = perFile.find((x) => x.startsWith(p + ':'));
    const hit = entry ? Number(/: (\d+) comment \+ (\d+) string/.exec(entry).slice(1).reduce((a, b) => Number(a) + Number(b), 0)) : 0;
    return { path: p, han, restorable: hit };
  })
  .sort((a, b) => a.han - a.restorable - (b.han - b.restorable));
console.log('\nresidue (han - restorable) worst 25:');
for (const r of residue.slice(0, 25)) console.log(`  ${r.han - r.restorable}\t${r.path}`);

fs.writeFileSync(path.join(OUT, 'purge-changes.json'), JSON.stringify(changes, null, 1));
console.log(`\nchanges recorded: ${changes.length} -> purge-changes.json ${APPLY ? '(APPLIED)' : '(dry-run)'}`);
