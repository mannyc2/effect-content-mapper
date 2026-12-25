import { defineConfig } from "vitest/config"

// Mutation testing runs tests again and again, so it leaves out those that start compilers.
export default defineConfig({
  test: { include: ["test/*.test.ts"], setupFiles: ["./test/setup.ts"] }
})
