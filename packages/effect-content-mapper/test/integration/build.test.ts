/**
 * What TypeScript keeps from one run to the next, and when it has to ask a mapper again.
 */
import { NodeServices } from "@effect/platform-node"
import { describe, expect, layer } from "@effect/vitest"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"
import * as String from "effect/String"
import { page } from "./fixtures/page.ts"

const files = {
  "globals.json": `{ "version": "string" }`,
  "a.page": "{{ version }}"
}

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  describe("tsc --build", () => {
    it.effect("does not check a project again as long as nothing has changed", () =>
      Effect.gen(function*() {
        const { build } = yield* makeProject
        expect(yield* build).not.toContain("up to date")
        expect(yield* build).toContain("up to date")
      }))

    it.effect("checks a project again after a file has changed that its mapper reads", () =>
      Effect.gen(function*() {
        const { build, write } = yield* makeProject
        yield* build
        yield* write("globals.json", `{ "version": "number" }`)
        expect(yield* build).toContain("a.page(1,4): error TS2322: Type 'number' is not assignable to type 'string'.")
      }))

    const makeProject = Effect.gen(function*() {
      const spawner = yield* ChildProcessSpawner
      const { compiler, write } = yield* ContentMapperTest.project({
        mappers: [page({ globals: "globals.json" })],
        compilerOptions: { composite: true, noEmit: false, outDir: "out" },
        files
      })
      return { write, build: spawner.string(compiler("--build", "--verbose")) }
    })
  })

  describe("tsc --watch", () => {
    it.effect("checks a project again when a file changes that its mapper reads", () =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner
        const { compiler, write } = yield* ContentMapperTest.project({
          // TypeScript does not watch what is in `node_modules`, where projects are otherwise.
          directory: yield* fs.makeTempDirectoryScoped(),
          mappers: [page({ globals: "globals.json" })],
          files
        })
        const { stdout } = yield* spawner.spawn(compiler("--watch"))
        const lines = yield* Stream.toQueue(Stream.splitLines(Stream.decodeText(stdout)), { capacity: "unbounded" })
        /** TypeScript may check more than once for one change, so this waits for the one that counts. */
        const waitFor = (text: string) => Effect.repeat(Queue.take(lines), { until: String.includes(text) })

        yield* waitFor("Found 0 errors")
        yield* write("globals.json", `{ "version": "number" }`)
        yield* waitFor("Found 1 error")
        yield* write("globals.json", files["globals.json"])
        yield* waitFor("Found 0 errors")
      }))
  })
})
