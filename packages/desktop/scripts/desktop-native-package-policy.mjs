import { keyringPlatformPackage } from "../../../scripts/stage-credential-keyring.mjs";
const SUPPORTED_DESKTOP_PLATFORM_KEYS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "win32-arm64",
  "win32-x64",
];

// sharp ships every platform's binary variant via optionalDependencies. electron-builder
// 26.17's pnpm collector follows the lockfile's all-platform graph and drags the darwin/linux
// and wrong-arch win32 variants (Mach-O/ELF, ~110MB uncompressed) into app.asar: it bloats the
// installer and signApp feeds them to Windows signing, triggering the 0x8010006a cascade
// (2026-10-26 CI incident; the signing hook now skips non-PE files by magic).
// Keep only the variant set the runtime actually resolves per target platform.
const SHARP_VARIANT_PACKAGES = [
  "sharp-win32-x64",
  "sharp-win32-arm64",
  "sharp-darwin-x64",
  "sharp-darwin-arm64",
  "sharp-libvips-darwin-x64",
  "sharp-libvips-darwin-arm64",
  "sharp-linux-x64",
  "sharp-linux-arm64",
  "sharp-libvips-linux-x64",
  "sharp-libvips-linux-arm64",
  "sharp-linuxmusl-x64",
  "sharp-linuxmusl-arm64",
  "sharp-libvips-linuxmusl-x64",
  "sharp-libvips-linuxmusl-arm64",
];

const SHARP_VARIANTS_BY_PLATFORM = {
  "win32-x64": ["sharp-win32-x64"],
  "win32-arm64": ["sharp-win32-arm64"],
  "darwin-x64": ["sharp-darwin-x64", "sharp-libvips-darwin-x64"],
  "darwin-arm64": ["sharp-darwin-arm64", "sharp-libvips-darwin-arm64"],
  "linux-x64": ["sharp-linux-x64", "sharp-libvips-linux-x64"],
  "linux-arm64": ["sharp-linux-arm64", "sharp-libvips-linux-arm64"],
};

function assertSupportedTargetPlatformKey(targetPlatformKey) {
  if (!SUPPORTED_DESKTOP_PLATFORM_KEYS.includes(targetPlatformKey)) {
    throw new Error(`Unsupported desktop target platform: ${targetPlatformKey}`);
  }
}

export function createDesktopNativePackagePrunePatterns(targetPlatformKey) {
  assertSupportedTargetPlatformKey(targetPlatformKey);

  const keyringVariants = [
    "darwin-arm64",
    "darwin-x64",
    "win32-arm64",
    "win32-x64",
    "linux-arm64",
    "linux-x64",
  ].map(keyringPlatformPackage);
  keyringVariants.push(
    "@napi-rs/keyring-linux-arm64-musl",
    "@napi-rs/keyring-linux-x64-musl",
    "@napi-rs/keyring-win32-ia32-msvc",
    "@napi-rs/keyring-freebsd-x64",
    "@napi-rs/keyring-linux-riscv64-gnu",
    "@napi-rs/keyring-linux-arm-gnueabihf",
  );
  return [
    ...keyringVariants
      .filter((name) => name !== keyringPlatformPackage(targetPlatformKey))
      .map((name) => `!node_modules/${name}/**`),
    // PDF preview is bundled into the renderer by Vite; pdfjs-dist's optional Canvas dep only
    // serves Node-side rendering, so the 8 pnpm cross-platform Canvas natives must stay out of the package.
    "!node_modules/@napi-rs/canvas/**",
    "!node_modules/@napi-rs/canvas-*/**",
    // Linux prebuilds are copied into node-pty during beforePack; source platform packages are not desktop runtime.
    "!node_modules/@lydell/node-pty-*/**",
    // Desktop runtime uses target prebuilds only; never ship packaging-host builds or ABI bin caches cross-platform.
    "!node_modules/node-pty/build/**",
    "!node_modules/node-pty/bin/**",
    ...SUPPORTED_DESKTOP_PLATFORM_KEYS.filter((key) => key !== targetPlatformKey).map(
      (key) => `!node_modules/node-pty/prebuilds/${key}/**`,
    ),
    // Prune non-target @img/sharp variants; the violation check below backstops the target set.
    ...SHARP_VARIANT_PACKAGES.filter(
      (name) => !SHARP_VARIANTS_BY_PLATFORM[targetPlatformKey].includes(name),
    ).map((name) => `!node_modules/@img/${name}/**`),
  ];
}

function normalizeAsarPath(path) {
  const normalized = path.trim().replaceAll("\\", "/");
  return normalized.startsWith("/") ? normalized : `/${normalized}`;
}

export function parseAsarListWithPackState(output) {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^(pack|unpack)\s*:\s*(.+)$/.exec(line);
      if (!match) {
        throw new Error(`Cannot parse asar pack state: ${line}`);
      }
      return { packState: match[1], path: normalizeAsarPath(match[2]) };
    });
}

function isNativeRuntimeFile(path, targetPlatformKey) {
  if (/\.(?:node|dll|dylib|exe)$/i.test(path)) return true;
  return path === `/node_modules/node-pty/prebuilds/${targetPlatformKey}/spawn-helper`;
}

export function findDesktopNativePackageViolations(entries, targetPlatformKey) {
  assertSupportedTargetPlatformKey(targetPlatformKey);
  const violations = [];

  for (const entry of entries) {
    const { packState, path } = entry;

    if (
      path === "/node_modules/@napi-rs/canvas" ||
      path.startsWith("/node_modules/@napi-rs/canvas/") ||
      path.startsWith("/node_modules/@napi-rs/canvas-")
    ) {
      violations.push(`Canvas native not needed by the renderer must not be packaged: ${path}`);
      continue;
    }

    const keyringMatch = /^\/node_modules\/(@napi-rs\/keyring-[a-z0-9-]+)(?:\/|$)/.exec(path);
    if (keyringMatch && keyringMatch[1] !== keyringPlatformPackage(targetPlatformKey)) {
      violations.push(`keyring carries a non-target-platform variant: ${keyringMatch[1]}`);
      continue;
    }

    // When a prune rule leaks or the collector regresses, non-target @img/sharp variants must fail closed here.
    const sharpVariantMatch = /^\/node_modules\/@img\/(sharp-[a-z0-9-]+)(?:\/|$)/.exec(path);
    if (
      sharpVariantMatch &&
      !SHARP_VARIANTS_BY_PLATFORM[targetPlatformKey].includes(sharpVariantMatch[1])
    ) {
      violations.push(`sharp carries a non-target-platform variant: ${sharpVariantMatch[1]} ${path}`);
      continue;
    }

    if (path.startsWith("/node_modules/@lydell/node-pty-")) {
      violations.push(`Platform source used only to prepare prebuilds must not be packaged: ${path}`);
      continue;
    }

    if (
      path.startsWith("/node_modules/node-pty/build/") ||
      path.startsWith("/node_modules/node-pty/bin/")
    ) {
      violations.push(`Packaging-host-built node-pty artifact must not be packaged: ${path}`);
      continue;
    }

    const nodePtyPrebuildMatch = /^\/node_modules\/node-pty\/prebuilds\/([^/]+)/.exec(path);
    if (nodePtyPrebuildMatch && nodePtyPrebuildMatch[1] !== targetPlatformKey) {
      violations.push(`node-pty carries a non-target-platform prebuild: ${path}`);
      continue;
    }

    if (isNativeRuntimeFile(path, targetPlatformKey) && packState !== "unpack") {
      violations.push(`Native file still packed into app.asar payload: ${path}`);
    }
  }

  return violations;
}
