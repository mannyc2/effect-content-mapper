/**
 * Shows what a mapper is doing in Effect's devtools.
 *
 * TypeScript starts mappers itself and hides what they print, so there is no terminal to look at. With this layer, one
 * environment variable streams spans and metrics to the Effect extension for VS Code, or to any `DevToolsServer`:
 *
 * ```sh
 * CONTENT_MAPPER_DEVTOOLS=1 npx tsc --runExternalCode
 * ```
 */
import * as Config from "effect/Config"
import * as DevTools from "effect/devtools/DevTools"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as String from "effect/String"

/**
 * Connects to devtools when `CONTENT_MAPPER_DEVTOOLS` is set, and does nothing otherwise. The value is an address such as
 * `ws://localhost:34437`, or anything else for that default. Provide it to `ContentMapperServer.layerStdio`.
 */
export const layer: Layer.Layer<never> = Layer.unwrap(
  Config.option(Config.String("CONTENT_MAPPER_DEVTOOLS")).pipe(
    Effect.orDie,
    Effect.map(Option.match({
      onNone: () => Layer.empty,
      onSome: (value) => DevTools.layer(String.startsWith(value, "ws") ? value : undefined)
    }))
  )
)
