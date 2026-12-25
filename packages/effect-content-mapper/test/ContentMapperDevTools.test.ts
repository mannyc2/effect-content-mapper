/**
 * Watching a mapper in Effect's devtools.
 */
import { NodeSocketServer } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import * as ContentMapperDevTools from "effect-content-mapper/ContentMapperDevTools"
import * as ConfigProvider from "effect/ConfigProvider"
import * as DevToolsServer from "effect/devtools/DevToolsServer"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as Queue from "effect/Queue"
import * as SocketServer from "effect/socket/SocketServer"
import * as Stream from "effect/Stream"

const environment = (variables: { readonly [name: string]: string }) =>
  Layer.succeed(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(variables))

it.live("streams spans to the address in CONTENT_MAPPER_DEVTOOLS", () =>
  Effect.gen(function*() {
    const spans = yield* Queue.make<string>()
    yield* Effect.forkScoped(
      DevToolsServer.run(({ queue }) =>
        Stream.runForEach(
          Stream.fromQueue(queue),
          (event) => Predicate.isTagged(event, "Span") ? Queue.offer(spans, event.name) : Effect.void
        )
      )
    )
    const { address } = yield* SocketServer.SocketServer
    const port = "port" in address ? address.port : undefined
    yield* Effect.void.pipe(
      Effect.withSpan("transform"),
      Effect.provide(ContentMapperDevTools.layer.pipe(
        Layer.provide(environment({ CONTENT_MAPPER_DEVTOOLS: `ws://localhost:${port}` }))
      ))
    )
    expect(yield* Queue.take(spans)).toBe("transform")
  }).pipe(Effect.provide(NodeSocketServer.layerWebSocket({ port: 0 }))))

it.effect("does nothing without it", () =>
  Effect.gen(function*() {
    const span = yield* Effect.currentSpan.pipe(
      Effect.withSpan("transform"),
      Effect.provide(Layer.provide(ContentMapperDevTools.layer, environment({})))
    )
    expect(span.name).toBe("transform")
  }))
