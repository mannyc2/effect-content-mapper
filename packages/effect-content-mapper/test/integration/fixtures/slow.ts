/**
 * A mapper that takes longer to start than the five seconds that TypeScript allows.
 */
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import type { SourceFile } from "effect-content-mapper/SourceFile"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Effect from "effect/Effect"

export const mapper = ContentMapper.make("slow", { extensions: [".slow"] })

export const layer = mapper.toLayer(Effect.as(Effect.sleep("5.2 seconds"), {
  transform: (file: SourceFile) => Effect.succeed(VirtualFile.ts`${Span.make(0, file.text.length)}`)
}))
