/**
 * One project, from the moment TypeScript opens it until it closes.
 */
// A project layer may fail with anything, and `failed` turns whatever it is into a message.
// @effect-diagnostics anyUnknownInErrorContext:off
import * as Arr from "effect/Array"
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import type { Digest } from "effect/crypto/Digest"
import * as Effect from "effect/Effect"
import * as ErrorReporter from "effect/ErrorReporter"
import * as Exit from "effect/Exit"
import type { FileSystem } from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import type { Path } from "effect/Path"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as Scope from "effect/Scope"
import * as TxReentrantLock from "effect/TxReentrantLock"
import type * as ContentMapper from "../ContentMapper.ts"
import { Diagnostic, OptionDiagnostic } from "../Diagnostic.ts"
import * as ProjectFiles from "../ProjectFiles.ts"
import type { OpenProjectParams, OpenProjectResult, TransformResult } from "../Protocol.ts"
import type { SourceFile } from "../SourceFile.ts"
import * as Span from "../Span.ts"
import * as VirtualFile from "../VirtualFile.ts"

/** What TypeScript can ask of a project. One that failed to open still gets requests. */
export interface Project {
  readonly opened: OpenProjectResult
  readonly transform: (file: SourceFile) => Effect.Effect<TransformResult>
  readonly close: Effect.Effect<void>
}

/**
 * Stands in for a file that could not be transformed. A default export of `any` spares files that import it an error
 * about the import.
 */
const placeholder = VirtualFile.ts`declare const _default: any\nexport default _default\n`

const messageOf = (error: unknown) => Cause.prettyErrors(Cause.fail(error))[0]!.message

/**
 * Turns whatever went wrong into diagnostics. That hides crashes from `RpcServer`, which logs and reports them
 * otherwise, so it happens here.
 */
const diagnose = Effect.fnUntraced(function*<E, D>(
  what: string,
  cause: Cause.Cause<E>,
  onFailure: (error: E) => ReadonlyArray<D>,
  onCrash: (message: string) => D
) {
  if (Cause.hasDies(cause)) {
    yield* Effect.logError(what, cause)
    yield* ErrorReporter.report(cause)
  }
  return cause.reasons.flatMap((reason) => {
    if (Cause.isFailReason(reason)) return onFailure(reason.error)
    const message = messageOf(Cause.squash(Cause.fromReasons([reason])))
    return [onCrash(
      `The mapper crashed: ${message}\nSet TS_CONTENT_MAPPER_DEBUG=1 and run tsc again for the full trace.`
    )]
  })
})

const isOptionDiagnostic = Schema.is(OptionDiagnostic)
const issues = SchemaIssue.makeFormatterStandardSchemaV1()

const optionDiagnostics = (error: unknown): ReadonlyArray<OptionDiagnostic> => {
  if (isOptionDiagnostic(error)) return [error]
  if (!Schema.isSchemaError(error)) return [new OptionDiagnostic({ message: messageOf(error) })]
  return issues(error.issue).issues.map(({ message, path }) =>
    // The type allows for symbols, which JSON does not have.
    new OptionDiagnostic({ message, path: path as ReadonlyArray<string | number> })
  )
}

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
      optionDiagnostics: yield* diagnose(
        `Could not open ${configFileName}`,
        cause,
        optionDiagnostics,
        (message) => new OptionDiagnostic({ message, code: 0 })
      )
    },
    transform: (file) => Effect.succeed(placeholder.render(file)),
    close: Effect.void
  }
})

const info = (
  mapper: ContentMapper.Any,
  { compilerOptions, configFileName }: OpenProjectParams,
  options: unknown,
  locale: Option.Option<string>
): ContentMapper.ProjectInfo<unknown, never> => {
  // TypeScript writes paths with forward slashes on every platform.
  const directory = configFileName.slice(0, configFileName.lastIndexOf("/") + 1)
  return {
    configFile: Option.liftPredicate(configFileName, (file) => file !== ""),
    resolve: (path) => /^(?:[/\\]|[a-z]:)/i.test(path) ? path : directory + path,
    options,
    compilerOptions: Record.filter(compilerOptions, (_, name) => mapper.compilerOptions.includes(name)),
    locale
  }
}

export const open = Effect.fnUntraced(function*(
  mapper: ContentMapper.Any,
  handler: ContentMapper.HandlerShape,
  params: OpenProjectParams,
  locale: Option.Option<string>
): Effect.fn.Return<Project, never, Digest | Scope.Scope> {
  const scope = yield* Effect.flatMap(Effect.scope, Scope.fork)
  const tracker = mapper.dynamicConfig
    // The layer of a dynamic mapper requires these, which its erased type does not say.
    ? yield* Effect.provideContext(ProjectFiles.track, handler.context as Context.Context<FileSystem | Path>)
    : ProjectFiles.untracked

  const services = yield* Effect.exit(Effect.gen(function*() {
    const options = yield* Schema.decodeUnknownEffect(mapper.options, { errors: "all", onExcessProperty: "error" })(
      params.options ?? {}
    )
    const given = Context.mergeAll(
      handler.context,
      tracker.services,
      Context.make(mapper.Project, info(mapper, params, options, locale))
    )
    const own = yield* Effect.provideContext(Layer.buildWithScope(handler.project, scope), given)
    return Context.merge(given, own)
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
        Effect.map((output) => output.render(file)),
        Effect.scoped,
        Effect.catchCause((cause) =>
          diagnose(
            `Could not transform ${file.path}`,
            cause,
            Arr.ensure,
            (message) => new Diagnostic({ message, span: Span.at(0), code: 0 })
          ).pipe(
            Effect.map((diagnostics) => placeholder.withDiagnostics(diagnostics).render(file))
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
