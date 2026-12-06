import { describe, expect, it } from "vitest";
import { createCompatibilityManifest, evaluateSourceServerCompatibility } from "../src/source-server/compatibility.js";

describe("source-server compatibility", () => {
  it("fork revision suffix on the same base version stays compatible with a plain-release peer", () => {
    // Fork builds carry a numeric commit-count suffix (4.0.0-44 = v4.0.0 plus 44 commits).
    // Strict semver would rank the suffix below the plain release and declare the fork
    // incompatible with a peer on its own base version.
    const controller = createCompatibilityManifest("4.0.0-44", "4.0.0");
    const server = createCompatibilityManifest("4.0.0", "4.0.0");

    const result = evaluateSourceServerCompatibility(controller, server);

    expect(result.compatible).toBe(true);
    expect(result.newerEndpoint).toBe("equal");
  });

  it("an older fork base against a newer minimum still requires the upgrade", () => {
    const controller = createCompatibilityManifest("3.15.1-30", "3.15.1");
    const server = createCompatibilityManifest("4.0.0", "4.0.0");

    const result = evaluateSourceServerCompatibility(server, controller);

    expect(result.compatible).toBe(false);
    expect(result.upgradeTarget).toBe("server");
  });

  it("plain equal versions stay equal and compatible", () => {
    const a = createCompatibilityManifest("4.0.0", "4.0.0");
    const b = createCompatibilityManifest("4.0.0", "4.0.0");

    const result = evaluateSourceServerCompatibility(a, b);

    expect(result.compatible).toBe(true);
    expect(result.newerEndpoint).toBe("equal");
  });
});
