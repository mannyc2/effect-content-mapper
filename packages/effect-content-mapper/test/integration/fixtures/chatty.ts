/**
 * A mapper that prints, in all the ways that code of others may. Stdout is where TypeScript expects its answers.
 */
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
// oxlint-disable effecttsgo/global-console-in-effect -- what this mapper is about
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"

export const mapper = ContentMapper.make("chatty", { extensions: [".chatty"] })

export const layer = mapper.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    console.log("log")
    console.info("info")
    console.debug("debug")
    console.dir("dir")
    console.dirxml("dirxml")
    yield* Console.log("Console.log")
    yield* Effect.log("Effect.log")
    return VirtualFile.ts`${Span.make(0, file.text.length)}`
  })
})
