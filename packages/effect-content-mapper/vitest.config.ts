import * as Doctest from "@effect/doctest/Plugin"
import { defineConfig } from "vitest/config"

const setupFiles = ["./test/setup.ts"]

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["test/*.test.ts"], setupFiles } },
      // These start compilers, which take their time on a busy machine.
      { test: { name: "integration", include: ["test/integration/*.test.ts"], setupFiles, testTimeout: 60_000 } },
      // Installs the packed package with npm, so this one needs a network.
      { test: { name: "package", include: ["test/package/*.test.ts"], setupFiles, testTimeout: 60_000 } },
      // Runs the examples in documentation that are marked `import.meta.vitest`.
      {
        plugins: [Doctest.plugin()],
        test: { name: "docs", include: [], includeSource: ["src/**/*.ts"], setupFiles, testTimeout: 30_000 }
      }
    ]
  }
})
