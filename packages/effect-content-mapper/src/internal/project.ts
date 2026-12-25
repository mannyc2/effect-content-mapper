/**
 * One project, from the moment TypeScript opens it until it closes.
 */
// oxlint-disable effecttsgo/any-unknown-in-error-context -- a project layer may fail with anything, and all of it is shown
import type * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import type { Digest } from "effect/crypto/Digest"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as String from "effect/String"
import * as TxReentrantLock from "effect/TxReentrantLock"
import type * as ContentMapper from "../ContentMapper.ts"
import type { OpenProjectParams, OpenProjectResult } from "../Protocol.ts"
import type { SourceFile } from "../SourceFile.ts"
import * as VirtualFile from "../VirtualFile.ts"
import * as failures from "./failures.ts"

/** What TypeScript can ask of a project. One that failed to open still gets requests. */
export interface Project {
  readonly opened: OpenProjectResult
  readonly transform: (file: SourceFile) => Effect.Effect<VirtualFile.Rendered>
  readonly close: Effect.Effect<void>
}

/**
 * Stands in for a file that could not be transformed. A default export of `any` spares files that import it an error
 * about the import.
 */
const placeholder = VirtualFile.ts`declare const _default: any\nexport default _default\n`

const render = (output: VirtualFile.VirtualFile, file: SourceFile) =>
  Effect.orDie(Effect.fromResult(VirtualFile.render(output, file)))

/** A project that could not open. The reason is shown in `tsconfig.json`, and its files keep quiet. */
export const failed = Effect.fnUntraced(function*(
  cause: Cause.Cause<unknown>,
  { configFileName }: OpenProjectParams,
  { configIdentity, watchedFiles }: Omit<OpenProjectResult, "optionDiagnostics">
): Effect.fn.Return<Project> {
  return {
    opened: {
      // The placeholder must not be cached as if it were the real thing.
      configIdentity: configIdentity && `failed:${configIdentity}`,
      watchedFiles,
      optionDiagnostics: yield* failures.inConfig(cause, configFileName)
    },
    transform: (file) => render(placeholder, file),
    close: Effect.void
  }
})

export const open = Effect.fnUntraced(function*(
  mapper: ContentMapper.Any,
  handler: ContentMapper.HandlerShape,
  params: OpenProjectParams,
  locale: Option.Option<string>
): Effect.fn.Return<Project, never, Digest | Scope.Scope> {
  const scope = yield* Effect.flatMap(Effect.scope, Scope.fork)
  const tracker = yield* handler.track

  const services = yield* Effect.exit(Effect.gen(function*() {
    const options = yield* decodeOptions(mapper.options, params)
    const shared = Context.mergeAll(
      handler.context,
      tracker.services,
      Context.make(mapper.Project, info(mapper, params, options, locale))
    )
    const own = yield* Effect.provideContext(Layer.buildWithScope(handler.project, scope), shared)
    return Context.merge(shared, own)
  }))
  const dependencies = yield* tracker.finish
  if (Exit.isFailure(services)) {
    yield* Scope.close(scope, services)
    return yield* failed(services.cause, params, dependencies)
  }

  // Transforms share the lock, and closing waits for them.
  const lock = yield* TxReentrantLock.make()
  return {
    opened: { ...dependencies, optionDiagnostics: [] },
    transform: (file) =>
      Effect.suspend(() => handler.transform(file)).pipe(
        Effect.flatMap((output) => render(output, file)),
        Effect.scoped,
        Effect.catchCause((cause) =>
          Effect.flatMap(
            failures.inFile(cause, file),
            (diagnostics) => render(VirtualFile.withDiagnostics(placeholder, diagnostics), file)
          )
        ),
        Effect.provideContext(services.value),
        (transform) => TxReentrantLock.withReadLock(lock, transform)
      ),
    close: Scope.close(scope, Exit.void).pipe(
      Effect.catchCause((cause) => Effect.logError("Could not close a project cleanly", cause)),
      (close) => TxReentrantLock.withWriteLock(lock, close)
    )
  }
})

const decodeOptions = (schema: Schema.Decoder<unknown>, { options = {} }: OpenProjectParams) =>
  Schema.decodeUnknownEffect(schema, { errors: "all", onExcessProperty: "error" })(options)

const info = (
  mapper: ContentMapper.Any,
  { compilerOptions, configFileName }: OpenProjectParams,
  options: unknown,
  locale: Option.Option<string>
): ContentMapper.ProjectInfo<unknown, never> => {
  // TypeScript writes paths with forward slashes on every platform. Bundlers and the command line write native ones.
  const directory = String.replace(configFileName, /[^/\\]*$/, "")
  return {
    configFile: Option.liftPredicate(configFileName, String.isNonEmpty),
    resolve: (path) => /^(?:[/\\]|[a-z]:)/i.test(path) ? path : directory + path,
    options,
    compilerOptions: Record.filter(compilerOptions, (_, name) => mapper.compilerOptions.includes(name)),
    locale
  }
}
