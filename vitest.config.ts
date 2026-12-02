import { coverageConfigDefaults, defineConfig } from "vitest/config";

export const mockIsolatedFiles = [
  "test/core/config-atomic.test.ts",
  "test/core/config-lock-identity.test.ts",
  "test/core/hash-store-open-errors.test.ts",
  "test/core/hash-store-prune-errors.test.ts",
  "test/core/anchor-registry-gc-errors.test.ts",
  "test/core/validation-access.test.ts",
  "test/tools/fs-write.cleanup.test.ts",
  "test/tools/fs-write-cleanup-on-error.test.ts",
  "test/tools/fs-write.permissions.test.ts",
  "test/core/startup.test.ts",
  "test/core/startup-maintenance.test.ts",
  "test/core/hash-store-engine.test.ts",
  "test/tools/grep-pool-skip.test.ts",
  "test/tools/grep-rg-errors.test.ts",
  "test/core/auto-read-all-fallback.test.ts",
  "test/tools/copy-move-stale-guard.test.ts",
];

export const heavyTestFiles = [
  "test/core/hashline-stress.test.ts",
  "test/core/hashline-property.test.ts",
  "test/core/hashline-limit.test.ts",
  "test/core/hashline-stable-mapping.test.ts",
  "test/integration/batch-solo-equivalence.test.ts",
];

export function buildTestConfig(extraExcludes: string[] = []) {
  return defineConfig({
    test: {
      testTimeout: 15000,
      projects: [
        {
          test: {
            name: "mock-isolated",
            setupFiles: ["./test/support/env-isolation.ts"],
            include: mockIsolatedFiles,
            isolate: true,
            testTimeout: 15000,
          },
        },
        {
          test: {
            name: "shared",
            setupFiles: ["./test/support/registry-cleanup.ts", "./test/support/env-isolation.ts"],
            include: ["test/**/*.test.ts"],
            exclude: [...mockIsolatedFiles, ...extraExcludes],
            isolate: false,
            testTimeout: 15000,
          },
        },
      ],
      coverage: {
        exclude: [...coverageConfigDefaults.exclude, "**/src/outline/vendor/**"],
      },
    },
  });
}

export default buildTestConfig();
