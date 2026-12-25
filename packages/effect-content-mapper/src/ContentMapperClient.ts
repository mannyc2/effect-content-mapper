/**
 * Uses content mappers without TypeScript: in tests, bundlers, playgrounds and command-line tools.
 */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as RpcTest from "effect/rpc/RpcTest"
import type { Scope } from "effect/Scope"
import type { CompilerOptions } from "typescript/sync"
import type * as ContentMapper from "./ContentMapper.ts"
import * as ContentMapperServer from "./ContentMapperServer.ts"
import * as Mapping from "./Mapping.ts"
import * as Protocol from "./Protocol.ts"
import { SourceFile } from "./SourceFile.ts"
import type { Rendered } from "./VirtualFile.ts"

/** What TypeScript would say about a project. */
export interface Settings<M extends ContentMapper.Any> {
  /** The options as written in `tsconfig.json`. */
  readonly options?: M["options"]["Encoded"] | undefined
  readonly compilerOptions?: Pick<CompilerOptions, M["compilerOptions"][number]> | undefined
  /** Defaults to `/project/tsconfig.json`. An empty string opens a project without a configuration file. */
  readonly configFile?: string | undefined
  readonly locale?: string | undefined
}

export interface Output extends Rendered {
  /** The generated code with a marker under every mapping, from `Mapping.annotate`. */
  readonly annotated: string
}

/** A project opened by {@link open}. */
export interface Project extends Protocol.OpenProjectResult {
  /** Transforms a file. The path only matters to mappers that look at it. */
  readonly transform: (text: string, path?: string) => Effect.Effect<Output>
}

/**
 * Opens a project with a mapper, in memory. The project closes with the scope.
 *
 * ```ts
 * const project = yield* ContentMapperClient.open(Env, EnvLive, { options: { secrets: ["KEY"] } })
 * const output = yield* project.transform("PORT=3000")
 * ```
 */
export const open = Effect.fnUntraced(function*<M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>,
  { compilerOptions, configFile = "/project/tsconfig.json", locale, options }: Settings<M> = {}
): Effect.fn.Return<Project, never, Scope | R> {
  const handlers = yield* Layer.build(ContentMapperServer.layerHandlers(mapper, handler))
  const client = yield* Effect.provideContext(RpcTest.makeClient(Protocol.Rpcs), handlers)
  const projectHandle = configFile
  yield* Effect.orDie(client.initialize({ locale: Option.fromNullishOr(locale), positionEncodings: ["utf-16"] }))
  const opened = yield* client.openProject({
    configFileName: configFile,
    projectHandle,
    compilerOptions: { ...compilerOptions },
    options
  }).pipe(Effect.orDie)
  yield* Effect.addFinalizer(() => Effect.ignore(client.closeProject({ projectHandle })))
  return {
    ...opened,
    transform: Effect.fnUntraced(function*(content, path = `/project/src/file${mapper.extensions[0]}`) {
      const output = yield* Effect.orDie(client.transform({ fileName: path, content, projectHandle }))
      return { ...output, annotated: Mapping.annotate(output, new SourceFile({ path, text: content })) }
    })
  }
})
