/**
 * A mapper with something to do at the end, for which it needs a moment. It leaves a file next to `tsconfig.json`.
 */
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"

export const mapper = ContentMapper.make("cleanup", { extensions: [".cleanup"], dynamicConfig: true })

export const layer = mapper.toLayer({
  project: Layer.effectDiscard(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const { resolve } = yield* mapper.Project
    yield* Effect.addFinalizer(() =>
      Effect.sleep("300 millis").pipe(
        Effect.andThen(fs.writeFileString(resolve("cleaned-up"), "")),
        Effect.orDie
      )
    )
  })),
  transform: () => Effect.succeed(VirtualFile.ts``)
})
