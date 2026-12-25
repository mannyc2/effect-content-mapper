/**
 * Loads mapped files in Vite and Rolldown.
 *
 * TypeScript type checks mapped files but never compiles them, so something else has to when the program runs. This
 * plugin gives the bundler the code the mapper generated for TypeScript, so what was checked is what runs.
 *
 * That suits mappers whose generated code is a real module. A mapper that only describes types, as those of UI
 * frameworks do, needs its framework's own plugin instead.
 */
import * as Array from "effect/Array"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as LayerRef from "effect/LayerRef"
import * as RegExp from "effect/RegExp"
import * as Result from "effect/Result"
import * as Scope from "effect/Scope"
import * as String from "effect/String"
import type * as ContentMapper from "./ContentMapper.ts"
import * as ContentMapperClient from "./ContentMapperClient.ts"
import * as compile from "./internal/compile.ts"
import { SourceFile } from "./SourceFile.ts"

/** The part of a Rolldown or Vite plugin that {@link make} returns. No bundler has to be installed for its types. */
export interface Plugin {
  readonly name: string
  readonly transform: {
    readonly filter: { readonly id: globalThis.RegExp }
    readonly handler: (this: PluginContext, code: string, id: string) => Promise<TransformResult>
  }
  readonly watchChange: (id: string) => Promise<void>
  readonly closeBundle: () => Promise<void>
}

/** A mapped file as JavaScript. */
export interface TransformResult {
  readonly code: string
  readonly moduleType: "js"
  /** Points at the original file, so that stack traces and debuggers do. */
  readonly map: { sources?: Array<string>; sourcesContent?: Array<string>; mappings: string }
}

/** What {@link Plugin} expects from the bundler. */
export interface PluginContext {
  readonly addWatchFile: (id: string) => void
  readonly error: (error: BuildError) => never
}

/** Ends a build. Lines count from one, and columns from zero. */
export interface BuildError {
  readonly message: string
  readonly id?: string
  readonly loc?: { readonly line: number; readonly column: number; readonly file: string }
}

export interface Settings<M extends ContentMapper.Any> extends ContentMapperClient.Settings<M> {
  /** Compiler options for turning the generated TypeScript into JavaScript, such as `jsxImportSource`. */
  readonly emit?: compile.CompilerOptions
}

/** What transforms share. */
class Compiler extends Context.Service<Compiler, {
  readonly project: ContentMapperClient.Project
  readonly compile: (output: ContentMapperClient.Output, file: SourceFile) => Effect.Effect<compile.Compiled>
}>()("effect-content-mapper/ContentMapperPlugin/Compiler") {}

/**
 * Creates a bundler plugin from a mapper.
 *
 * ```ts
 * // vite.config.ts
 * export default { plugins: [ContentMapperPlugin.make(Env, EnvLive)] }
 * ```
 *
 * The layer has to bring its own dependencies, because a bundler cannot provide any. Pass the same `options` as in
 * `tsconfig.json`.
 */
export const make = <M extends ContentMapper.Any, E>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E>,
  { emit, ...settings }: Settings<M> = {}
): Plugin => {
  const layer = Layer.effect(
    Compiler,
    Effect.gen(function*() {
      return Compiler.of({
        project: yield* ContentMapperClient.open(mapper, handler, settings),
        compile: yield* compile.makeCompile(emit)
      })
    })
  )
  // Starts with the first file, so a bundler that only loads its configuration pays nothing. Its scope stays open,
  // because `closeBundle` ends everything in it.
  const running = LayerRef.make(layer, { idleTimeToLive: Duration.infinity }).pipe(
    Scope.provide(Scope.makeUnsafe()),
    Effect.runSync
  )
  /** What the project layer has read. */
  const dependencies = new Set<string>()

  const load = Effect.fnUntraced(function*(
    file: SourceFile
  ): Effect.fn.Return<TransformResult, BuildError, Compiler> {
    const compiler = yield* Compiler
    const { optionDiagnostics, transform, watchedFiles } = compiler.project
    for (const path of watchedFiles) dependencies.add(normalize(path))
    if (Array.isReadonlyArrayNonEmpty(optionDiagnostics)) {
      return yield* Effect.fail({ message: optionDiagnostics[0].toString() })
    }
    const output = yield* transform(file.text, file.path)
    if (Array.isReadonlyArrayNonEmpty(output.diagnostics)) {
      const [{ message, span }] = output.diagnostics
      const { character, line } = file.positionAt(span.start)
      return yield* Effect.fail({
        message,
        id: file.path,
        loc: { file: file.path, line: line + 1, column: character }
      })
    }
    if (output.extension === ".json") {
      return { code: `export default ${output.text}`, moduleType: "js", map: { mappings: "" } }
    }
    const { code, mappings } = yield* compiler.compile(output, file)
    return { code, moduleType: "js", map: { sources: [file.path], sourcesContent: [file.text], mappings } }
  })

  return {
    name: `content-mapper:${mapper.name}`,
    transform: {
      filter: { id: new RegExp.RegExp(`(?:${Array.join(Array.map(mapper.extensions, RegExp.escape), "|")})$`) },
      handler(text, id) {
        return load(new SourceFile({ path: id, text })).pipe(
          // oxlint-disable-next-line effecttsgo/strict-effect-provide -- each hook of a bundler is an entry point
          Effect.provide(running.get),
          Effect.result,
          Effect.runPromise
        ).then((result) => {
          for (const path of dependencies) this.addWatchFile(path)
          return Result.isSuccess(result) ? result.success : this.error(result.failure)
        })
      }
    },
    // The next file starts over.
    watchChange: (id) => dependencies.has(normalize(id)) ? Effect.runPromise(running.invalidate) : Promise.resolve(),
    closeBundle: () => Effect.runPromise(running.invalidate)
  }
}

const normalize = (path: string) => String.replaceAll(path, "\\", "/")
