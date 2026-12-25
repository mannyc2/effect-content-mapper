import { it, vi } from "@effect/vitest"
import { ConfigProvider, Effect } from "effect"
import * as ContentMapperDevTools from "effect-content-mapper/ContentMapperDevTools"
import { Assert } from "effect/testing"

it.live("connects to the address in the variable, or to the default one for any other value", () =>
  Effect.gen(function*() {
    const urls: Array<string> = []
    vi.stubGlobal(
      "WebSocket",
      class extends EventTarget {
        constructor(url: string) {
          super()
          urls.push(url)
        }
        close() {}
      }
    )
    const values = [undefined, "ws://host:1", "1"]
    yield* Effect.forEach(values, (CONTENT_MAPPER_DEVTOOLS) =>
      Effect.sleep("10 millis").pipe(
        Effect.provide(ContentMapperDevTools.layer),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ CONTENT_MAPPER_DEVTOOLS })
        )
      ), { concurrency: "unbounded" })
    Assert.sameMembers(urls, ["ws://host:1", "ws://localhost:34437"])
  }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))))
