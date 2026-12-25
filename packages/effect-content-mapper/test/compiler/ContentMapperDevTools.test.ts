import { NodeServices, NodeSocketServer } from "@effect/platform-node"
import { describe, it, vi } from "@effect/vitest"
import { Effect, Logger, Queue, Stream } from "effect"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import { DevToolsServer } from "effect/devtools"
import { SocketServer } from "effect/socket"
import { Assert } from "effect/testing"
import { asProcess } from "../fixtures/mappers.ts"

const restoring = Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs()))

const typecheck = Effect.flatMap(
  ContentMapperTest.project({ mappers: [asProcess("copy")], files: { "a.copy": "const a = 1" } }),
  (project) => project.typecheck
)

describe("ContentMapperDevTools under tsc", () => {
  it.live("streams spans to devtools", () =>
    Effect.gen(function*() {
      const { address } = yield* SocketServer.SocketServer
      vi.stubEnv("CONTENT_MAPPER_DEVTOOLS", `ws://localhost:${"port" in address ? address.port : ""}`)
      const spans = yield* Queue.make<string>()
      yield* Effect.forkScoped(
        DevToolsServer.run(({ queue }) =>
          Stream.runForEach(Stream.fromQueue(queue), (event) =>
            event._tag === "Span" && event.status._tag === "Ended"
              ? Queue.offer(spans, `${event.name} ${event.attributes.get("file.path")}`)
              : Effect.void)
        )
      )
      Assert.equals((yield* typecheck).errors, [])
      Assert.match((yield* Queue.takeAll(spans)).join("\n"), /^ContentMapper\.transform \/.*\/a\.copy$/m)
    }).pipe(
      // The server logs that it was interrupted, which is how this test ends it.
      Effect.provide([NodeServices.layer, NodeSocketServer.layerWebSocket({ port: 0 }), Logger.layer([])]),
      restoring
    ))

  it.live("does not get in the way when nobody listens", () =>
    Effect.gen(function*() {
      vi.stubEnv("CONTENT_MAPPER_DEVTOOLS", "ws://localhost:9")
      Assert.equals((yield* typecheck).output, "")
    }).pipe(Effect.provide(NodeServices.layer), restoring))
})
