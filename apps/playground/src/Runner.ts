/**
 * Runs projects away from the page, because a mapper that never ends must not take the page with it.
 *
 * A link can bring someone else's mapper, and it runs at once. It can do no harm there: a worker has no access to the page,
 * and this site has no accounts and stores nothing.
 */
import { BrowserWorker } from "@effect/platform-browser"
import { Context, Duration, Effect, Layer, LayerRef } from "effect"
import { Rpc, RpcClient, type RpcClientError, RpcGroup } from "effect/rpc"
import { Output, Project } from "./Project.ts"

/** What the worker does. */
export class Rpcs extends RpcGroup.make(Rpc.make("run", { payload: Project, success: Output })) {}

export class Runner extends Context.Service<Runner, {
  readonly run: (project: Project) => Effect.Effect<Output>
}>()("playground/Runner") {
  /** One worker runs them all. If a project takes too long, the worker ends, and the next project gets another. */
  static readonly layer = Layer.effect(
    Runner,
    Effect.gen(function*() {
      const worker = yield* LayerRef.make(WorkerClient.layer, { idleTimeToLive: Duration.infinity })
      return Runner.of({
        run: (project) =>
          Effect.flatMap(WorkerClient, (client) => client.run(project)).pipe(
            // oxlint-disable-next-line effecttsgo/strict-effect-provide -- the worker can be another one each time
            Effect.provide(worker.get),
            Effect.orDie,
            Effect.timeoutOrElse({
              duration: "5 seconds",
              orElse: () => Effect.as(worker.invalidate, tookTooLong)
            })
          )
      })
    })
  )
}

const tookTooLong: Output = {
  files: [],
  problems: [{ part: "mapper", message: "This mapper did not finish within five seconds.", span: null }],
  printed: []
}

class WorkerClient
  extends Context.Service<WorkerClient, RpcClient.FromGroup<typeof Rpcs, RpcClientError.RpcClientError>>()(
    "playground/WorkerClient"
  )
{
  static readonly layer = Layer.effect(WorkerClient, RpcClient.make(Rpcs)).pipe(
    Layer.provide(RpcClient.layerProtocolWorker({ size: 1, concurrency: 10 })),
    Layer.provide(Layer.unwrap(Effect.gen(function*() {
      const worker = yield* Effect.acquireRelease(
        Effect.sync(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })),
        (started) => Effect.sync(() => started.terminate())
      )
      return BrowserWorker.layer(() => worker)
    })))
  )
}
