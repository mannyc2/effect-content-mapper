/**
 * Mapped files in Vite's development server, which loads them one by one and watches what they depend on.
 */
import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import * as ContentMapperPlugin from "effect-content-mapper/ContentMapperPlugin"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Vite from "vite"
import { Page, PageLive } from "../../../../examples/page-mapper/src/mapper.ts"

layer(NodeServices.layer, { excludeTestServices: true })("Vite", (it) => {
  it.effect("loads a mapped file, and again when something changes that its mapper reads", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const folder = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath)
      yield* fs.writeFileString(path.join(folder, "a.page"), `<script>export const answer: number = 42</script>`)
      yield* fs.writeFileString(path.join(folder, "globals.json"), "not JSON")

      const server = yield* Effect.acquireRelease(
        Effect.promise(() =>
          Vite.createServer({
            root: folder,
            configFile: false,
            logLevel: "silent",
            server: { middlewareMode: true, ws: false },
            plugins: [
              ContentMapperPlugin.make(Page, Layer.provide(PageLive, NodeServices.layer), {
                configFile: path.join(folder, "tsconfig.json"),
                options: { globals: "globals.json" }
              })
            ]
          })
        ),
        (started) => Effect.promise(() => started.close())
      )
      const load = Effect.tryPromise({
        try: () => server.ssrLoadModule("/a.page"),
        catch: (error) => error instanceof Error ? error.message : "not an error"
      })

      expect(yield* Effect.flip(load)).toContain("JSON")
      yield* fs.writeFileString(path.join(folder, "globals.json"), "{}")
      const module = yield* load.pipe(Effect.eventually, Effect.timeout("10 seconds"))
      expect(module["answer"]).toBe(42)
    }))
})
