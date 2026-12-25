/**
 * Runs content mappers for TypeScript.
 *
 * ```ts
 * import { NodeRuntime, NodeServices } from "@effect/platform-node"
 * import { Layer } from "effect"
 * import { ContentMapperServer } from "effect-content-mapper"
 *
 * ContentMapperServer.layerStdio(Env, EnvLive).pipe(
 *   Layer.provide(NodeServices.layer),
 *   Layer.launch,
 *   NodeRuntime.runMain
 * )
 * ```
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Digest from "effect/crypto/Digest"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Metric from "effect/Metric"
import * as MutableHashMap from "effect/MutableHashMap"
import * as Option from "effect/Option"
import * as Ref from "effect/Ref"
import type * as Rpc from "effect/rpc/Rpc"
import type * as RpcGroup from "effect/rpc/RpcGroup"
import * as RpcServer from "effect/rpc/RpcServer"
import * as Scope from "effect/Scope"
import type * as Stdio from "effect/Stdio"
import type * as ContentMapper from "./ContentMapper.ts"
import * as project from "./internal/project.ts"
import * as LspSerialization from "./LspSerialization.ts"
import * as Protocol from "./Protocol.ts"
import { SourceFile } from "./SourceFile.ts"

/** How long transforms take, by mapper. */
export const transformDuration = Metric.timer("content_mapper_transform_duration", {
  description: "Time spent transforming one file"
})

/** How many projects are open, by mapper. */
export const openProjects = Metric.gauge("content_mapper_open_projects", {
  description: "Projects TypeScript has open"
})

/**
 * Implements TypeScript's protocol for a mapper, without choosing a transport.
 *
 * Use it to serve `Protocol.Rpcs` some other way, for example over HTTP to a playground. Set `disableFatalDefects`,
 * because a fatal defect is answered without the request's id, and the client would wait for the real answer forever.
 */
export const layerHandlers = <M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>
): Layer.Layer<Rpc.ToHandler<RpcGroup.Rpcs<typeof Protocol.Rpcs>>, never, R> =>
  Protocol.Rpcs.toLayer(Effect.gen(function*() {
    const scope = yield* Effect.scope
    const locale = yield* Ref.make(Option.none<string>())
    const projects = MutableHashMap.empty<string, project.Project>()
    const duration = Metric.withAttributes(transformDuration, { mapper: mapper.name })
    const gauge = Metric.withAttributes(openProjects, { mapper: mapper.name })
    const count = Effect.suspend(() => Metric.update(gauge, MutableHashMap.size(projects)))

    const find = (handle: string) =>
      Option.match(MutableHashMap.get(projects, handle), {
        onNone: () => Effect.die(new Cause.IllegalArgumentError(`There is no open project "${handle}"`)),
        onSome: Effect.succeed
      })

    // TypeScript 7.1 kills a mapper that has not answered `initialize` within five seconds. The handshake needs nothing
    // but the definition, so the services build behind it and the first project waits for them.
    const building = yield* Effect.forkScoped(Layer.build(handler))

    return Protocol.Rpcs.of({
      initialize: (params) =>
        Effect.as(
          Ref.set(locale, params.locale),
          { positionEncoding: "utf-16", diagnosticSource: mapper.name }
        ),

      openProject: Effect.fnUntraced(function*(params) {
        const opened = yield* Effect.gen(function*() {
          const context = yield* Fiber.join(building)
          return yield* project.open(mapper, Context.get(context, mapper.Handler), params, yield* Ref.get(locale))
        }).pipe(
          Effect.catchCause((cause) =>
            project.failed(cause, params, { configIdentity: mapper.dynamicConfig ? "unknown" : "", watchedFiles: [] })
          ),
          // A request has a scope too, but a project outlives the one that opens it.
          Scope.provide(scope)
        )
        MutableHashMap.set(projects, params.projectHandle, opened)
        yield* count
        return opened.opened
      }),

      transform: Effect.fnUntraced(function*({ content, fileName, projectHandle }) {
        yield* Effect.annotateCurrentSpan("file.path", fileName)
        const { transform } = yield* find(projectHandle)
        return yield* Effect.trackDuration(transform(new SourceFile({ path: fileName, text: content })), duration)
      }),

      closeProject: Effect.fnUntraced(function*({ projectHandle }) {
        const { close } = yield* find(projectHandle)
        yield* close
        MutableHashMap.remove(projects, projectHandle)
        yield* count
        return null
      })
    })
  })).pipe(Layer.provide(Digest.layerWebCrypto))

/**
 * Stdout belongs to the protocol, and one stray line on it breaks the connection. Logs, and whatever a parser prints,
 * go to stderr while the server runs.
 */
const protectStdout = Layer.effectDiscard(Effect.acquireRelease(
  Effect.sync(() => {
    const { debug, dir, dirxml, error, info, log } = globalThis.console
    Object.assign(globalThis.console, { debug: error, dir: error, dirxml: error, info: error, log: error })
    return { debug, dir, dirxml, info, log }
  }),
  (original) => Effect.sync(() => Object.assign(globalThis.console, original))
))

/**
 * Serves a mapper to the TypeScript process that started it, over stdin and stdout.
 *
 * Launch it as the program's main effect. It ends when TypeScript closes stdin.
 *
 * **Gotchas**
 *
 * TypeScript kills the process as soon as it is done, so finalizers of this layer usually do not run. Those of the
 * mapper's project layer do.
 */
export const layerStdio = <M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>
): Layer.Layer<never, never, Stdio.Stdio | R> =>
  RpcServer.layer(Protocol.Rpcs, {
    disableFatalDefects: true,
    spanPrefix: "ContentMapper",
    spanAttributes: { "content_mapper.name": mapper.name }
  }).pipe(
    Layer.provide(layerHandlers(mapper, handler)),
    // Not together with another layer, because the end of stdin only interrupts the fiber that built this one.
    Layer.provide(RpcServer.layerProtocolStdio({ onStdinEnd: "interrupt" })),
    Layer.provide([LspSerialization.layer, protectStdout])
  )
