import type { ForceUpdateConfig } from "./coding-plan-subscription.js";

export interface ForceUpdateRequirement {
  currentVersion: string;
  minimalVersion: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(version: string): ParsedSemver | null {
  const normalized = version.trim().replace(/^v/i, "");

  // Remote config may send major-only ("45") or major.minor ("4.5") versions;
  // strict semver (X.Y.Z) parsing returns null and resolveForceUpdateRequirement
  // never fires. Try the standard then the padded form, tolerating server shorthand.
  const strictMatch = normalized.match(
    /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/,
  );
  if (strictMatch) {
    return {
      major: Number(strictMatch[1]!),
      minor: Number(strictMatch[2]!),
      patch: Number(strictMatch[3]!),
      prerelease: strictMatch[4]?.split(".") ?? [],
    };
  }

  // Pad major-only ("45" -> "45.0.0")
  const majorOnly = normalized.match(/^(\d+)$/);
  if (majorOnly) {
    return {
      major: Number(majorOnly[1]!),
      minor: 0,
      patch: 0,
      prerelease: [],
    };
  }

  // Pad major.minor ("4.5" -> "4.5.0")
  const majorMinor = normalized.match(/^(\d+)\.(\d+)$/);
  if (majorMinor) {
    return {
      major: Number(majorMinor[1]!),
      minor: Number(majorMinor[2]!),
      patch: 0,
      prerelease: [],
    };
  }

  return null;
}

function comparePrerelease(left: string[], right: string[]): number {
  if (left.length === 0 && right.length === 0) {
    return 0;
  }
  if (left.length === 0) {
    return 1;
  }
  if (right.length === 0) {
    return -1;
  }

  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = left[index];
    const rightPart = right[index];
    if (leftPart === undefined) {
      return -1;
    }
    if (rightPart === undefined) {
      return 1;
    }

    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) {
      const delta = Number(leftPart) - Number(rightPart);
      if (delta !== 0) {
        return delta > 0 ? 1 : -1;
      }
      continue;
    }
    if (leftNumeric !== rightNumeric) {
      return leftNumeric ? -1 : 1;
    }

    const delta = leftPart.localeCompare(rightPart);
    if (delta !== 0) {
      return delta > 0 ? 1 : -1;
    }
  }

  return 0;
}

export function compareSemverVersions(leftVersion: string, rightVersion: string): number | null {
  const left = parseSemver(leftVersion);
  const right = parseSemver(rightVersion);
  if (!left || !right) {
    return null;
  }

  for (const key of ["major", "minor", "patch"] as const) {
    const delta = left[key] - right[key];
    if (delta !== 0) {
      return delta > 0 ? 1 : -1;
    }
  }

  return comparePrerelease(left.prerelease, right.prerelease);
}

// Fork builds append a numeric revision to the base release (`3.15.1-30` means v3.15.1
// plus 30 commits; see resolveForkVersion in packages/desktop/scripts/build-metadata.mjs).
// Strict semver ranks every prerelease below its own release, so that suffix makes a newer
// fork build compare as older than a minimum equal to its own base version and trips the
// startup gate on every launch. The suffix is a commit count, not a prerelease: drop a
// trailing purely numeric single segment before the gate comparison. Alphanumeric or
// multi-segment prereleases (for example 4.0.0-beta.1) keep strict semver ordering.
export function stripForkRevisionSuffix(version: string): string {
  const match = version.trim().replace(/^v/i, "").match(/^(\d+\.\d+\.\d+)-\d+$/);
  return match?.[1] ?? version;
}

export function resolveForceUpdateRequirement(params: {
  currentVersion: string;
  forceUpdate?: ForceUpdateConfig | null;
}): ForceUpdateRequirement | null {
  const minimalVersion = params.forceUpdate?.minimalVersion.trim();
  if (!minimalVersion) {
    return null;
  }

  const comparison = compareSemverVersions(
    stripForkRevisionSuffix(params.currentVersion),
    minimalVersion,
  );
  if (comparison === null || comparison >= 0) {
    return null;
  }

  return {
    currentVersion: params.currentVersion,
    minimalVersion,
  };
}
