/**
 * A mapper with a bug.
 */
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as Effect from "effect/Effect"

export const mapper = ContentMapper.make("crash", { extensions: [".crash"] })

export const layer = mapper.toLayer({ transform: () => Effect.die(new Error("Oh no")) })
