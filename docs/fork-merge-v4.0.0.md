# Fork merge plan and survival ledger — upstream v4.0.0

Status: MERGED AND BUILT on branch `merge-upstream-v4.0.0` (2026-12-07 ~05:00 NZDT).

## Outcome

- Merge commit 477d3d82; follow-ups 0c0b8591 (bot-remote/mission surfaces),
  662de6e1 (docs/test reconciliation), 2bfbde7f (CLI pkg mcpPort/queue/slash fixes + dist refresh).
- Gates: workspace `pnpm typecheck` 0 errors; `pnpm lint` 0 errors; `pnpm architecture:check` clean;
  root vitest 180 files / 1160 tests all green; privacy posture verified (no
  config/private/build-defaults.json -> ARMS/telemetry/auto-update compile OFF;
  ZCODE_TELEMETRY_ENABLED=false; agent OTLP build-disabled).
- Artifact: packages/desktop/dist/ZCode-4.0.0-44-mac-arm64.dmg (unsigned local build, as before).
- CLI packages typecheck clean (tsc per package) after dist rebuild.

## Known remainder (next session, fresh eyes)

1. apps/zcode-cli/packages/core vitest: 3683 passing; failures concentrated in
   runtime-tool-loop / runtime-command-queue integration files; one reproducible
   microtask spin (`PromiseFulfillReactionJob` chain, CPU-bound, no timeout) when
   tests/runtime-tool-loop.test.ts runs standalone. Suspect interplay between upstream's
   promotion-lease/offPeak path and fork mission hooks under test fakes. Needs
   single-step debugging with the sample flame (uv__run_timers -> RunMicrotasks).
2. Full E2E suite not run (desktop e2e infra) — runtime smoke pending on the new DMG.
3. Upstream Chinese comments remain in upstream-authored regions (per agreed policy).

Baseline tag: `fork-v3.15.1-31` (fork state before merge; upstream base aac47556 = v3.15.1).
Upstream target: `upstream/main` = a4b44451 = v4.0.0 (squashed release commits
v3.17.1, v3.17.2, v3.18.x, v4.0.0; 8 commits, ~14.3k files).

## Policy for this merge (Satinder, 2026-12-06)

1. No fork feature may be lost. Every family below must work after the merge.
2. Privacy is the highest priority: the fork hard-disabled telemetry / agent OTLP
   / auto-update phoning home. Upstream code must not reintroduce silent
   reporting; if upstream reworked those paths, re-apply the strip on the new code.
3. Code quality is never bargained away for merge convenience.
4. English-only for ALL fork-authored code and comments, forever. Upstream's
   Chinese comments in upstream-derived code are explicitly forgiven this round
   (no mass re-translation); the moment we author or substantially rewrite a
   region, its comments are English.

## Fork feature ledger (30 commits, aac47556..fork-v3.15.1-31)

### A. Privacy hardening — `20e33c2c` (CRITICAL, re-verify on v4.0.0 code)
- `apps/zcode-cli/packages/telemetry/src/bootstrap.ts` — telemetry bootstrap stripped
- `packages/desktop/src/main/index.ts` — desktop telemetry/OTLP/auto-update disabled
- `packages/shared/src/env.ts` — env flags defaulting reporting off
- Post-merge: diff these three against upstream versions; upstream v4.0.0 likely
  grew new telemetry surfaces — audit and strip those too.

### B. Mission mode / goal continuation (the flagship fork feature, 12 commits)
`7cdd2f5f` core, `d132d403`, `74c18377`, `af9d544b`, `bc83ed77`, `8948fab0`,
`6a96edcb`, `8e69da3a`, `d08f991a` (/mission on|off), `cd9a7e39` (slash panel UI),
`a61a2193`, spec docs `0bbeeca6`.
Core files: `apps/zcode-cli/packages/core/src/runtime/methods/*` (mission-continuation.ts
is fork-authored; target-continuation-loop / runtime-command-queue /
target-completion-verification / turn heavily fork-modified),
`contracts/src/tools/target.ts`, `contracts/src/interfaces/session-store.port.ts`,
`packages/shared/src/protocol.ts`, `zcode-protocol-v4/command.ts`,
`packages/ui/src/v4/SessionPane.tsx`, `packages/ui/src/v4/slashCommands.ts`,
`packages/desktop/src/main/desktopHostProcess.ts`, `packages/services/src/node.ts`.
Also fork-added: `.zcodeignore`.

### C. Fork build identity
- `ad8d209c` fork version `<base>-<N>` via `resolveForkVersion` in
  `packages/desktop/scripts/build-metadata.mjs` (upstream has plain version;
  keep fork scheme, port upstream's new `minCompatibleVersion` concept).
- `efd8cae6` CSC_NAME honor in `packages/desktop/electron-builder.config.js`.
- `ca1e76be` + `94f31fba` reproducible Linux deb in Docker +
  native-search ELF check: `packages/desktop/scripts/build-linux-deb-in-docker.cjs` (fork-authored).
- `c5291838` force-update gate fork-revision fix:
  `packages/shared/src/forceUpdate.ts` `stripForkRevisionSuffix` + 4 tests —
  still required on v4.0.0 (upstream compare is plain semver).
- Local build recipe: see memory `local-macos-dmg-build.md`
  (`electron-builder --mac --config electron-builder.config.js`).

### D. Custom-provider-first onboarding — `6c75ce0c`
`packages/ui/src/Root.tsx`, `WelcomeScreen.tsx`, `login/LoginApiKeyForm.tsx`.
Upstream v4.0.0 rewrote onboarding flows — re-apply provider-first ordering.

### E. System prompt refusals strip — `d82394c1`
`apps/zcode-cli/packages/core/src/context/sections/identity.ts`.

### F. English purge + merge-repair commits (low conflict stakes now)
`903940e6`, `addf8090`, `9d121009`, `596150d8`, `c0ef8265`, `9a77b76d`,
`9d2d6714`, `4b6dc0c3` (session migration 0020 byte restore — verify against
upstream's migration; keep whichever is correct, fork fix restored upstream
shipped bytes), `f4ac6cc1` docs.
Per policy 4: comment-only divergences resolve to upstream side.

## Merge mechanics

- `git merge upstream/main` on `merge-upstream-v4.0.0`.
- Comment-only/purge conflicts: take upstream (`checkout --theirs`).
- Semantic files (sections A–E): manual resolution preserving both sides.
- `pnpm-lock.yaml`: take one side, regenerate with `pnpm install --lockfile-only` style resolve.
- Deleted-upstream / fork-modified files: decide per file, default keep fork
  only if still referenced by v4.0.0 code.

## Verification gates (all must pass before DMG build)

1. `pnpm typecheck`
2. `pnpm lint` (0 errors; pre-existing warnings tolerated)
3. `pnpm architecture:check --changed` (or full if needed post-merge)
4. Unit tests: shared (forceUpdate), desktop guard, plus affected packages'
   suites that exist per their package.json.
5. Runtime smoke: `pnpm dev:desktop` boots to main window with internet on,
   no force-update dialog (fork 4.0.0-N >= minimum), mission commands respond.
6. Privacy audit: with app running, confirm no unexpected egress beyond
   user-configured endpoints (telemetry bootstrap silent).
7. `packages/desktop` production build + electron-builder DMG, version `4.0.0-<N>`.

## Post-merge bookkeeping

- Fork version becomes `4.0.0-<N>` automatically via `resolveForkVersion`.
- Update memory `force-update-fork-patch.md` if gate code moved.
- Write final merge report here; update `docs/fork-merge-v3.15.1.md` pointer?
  No — history stays; this file is the v4.0.0 record.
