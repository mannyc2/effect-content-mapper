/**
 * Loads mapped files in Vite and Rolldown.
 *
 * TypeScript type checks mapped files but never compiles them, so something else has to when the program runs. This
 * plugin gives the bundler the code the mapper generated for TypeScript, so what was checked is what runs.
 *
 * That suits mappers whose generated code is a real module. A mapper that only describes types, as those of UI
 * frameworks do, needs its framework's own plugin instead.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as ManagedRuntime from "effect/ManagedRuntime"
import * as RegExp from "effect/RegExp"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as TypeScript from "typescript/async"
import type * as ContentMapper from "./ContentMapper.ts"
import * as ContentMapperClient from "./ContentMapperClient.ts"
import type { MappedOutput } from "./Protocol.ts"
import { countWhile, SourceFile } from "./SourceFile.ts"
import * as SourceMap from "./SourceMap.ts"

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
  readonly emit?: TypeScript.TranspileOptions["compilerOptions"]
}

class Compiler extends Context.Service<Compiler, {
  readonly project: ContentMapperClient.Project
  readonly typescript: TypeScript.API
}>()("effect-content-mapper/ContentMapperPlugin/Compiler") {}

const decodeSourceMap = Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({ mappings: SourceMap.Mappings })))

/**
 * Takes JavaScript from its place in the TypeScript a mapper generated to its place in the original file. What the
 * mapper made up has none.
 */
const compose = (
  segments: ReadonlyArray<SourceMap.Segment>,
  { mappings, text }: MappedOutput,
  file: SourceFile
): ReadonlyArray<SourceMap.Segment> => {
  // JavaScript has more line endings than `SourceFile`, which counts lines like editors do.
  const lineStarts = [0, ...Array.from(text.matchAll(/\r\n|[\n\r\u2028\u2029]/g), (_) => _.index + _[0].length)]
  // JavaScript that comes from nowhere counts as coming from before all mappings, so it stays that way.
  return segments.map(({ column, line, originalColumn = -1, originalLine = 0 }) => {
    const offset = lineStarts[originalLine]! + originalColumn
    const mapping = mappings[countWhile(mappings, (_) => _.generated.end <= offset)]
    if (mapping === undefined || mapping.generated.start > offset) return { line, column }
    const original = file.positionAt(
      mapping.original.start + (mapping.kind === "verbatim" ? offset - mapping.generated.start : 0)
    )
    return { line, column, source: 0, originalLine: original.line, originalColumn: original.character }
  })
}

const normalize = (path: string) => path.replaceAll("\\", "/")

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
  // Nothing in it starts before the first file, so a bundler that only loads its configuration pays nothing.
  const start = () =>
    ManagedRuntime.make(Layer.effect(
      Compiler,
      Effect.gen(function*() {
        const project = yield* ContentMapperClient.open(mapper, handler, settings)
        const typescript = yield* Effect.acquireRelease(
          Effect.sync(() => new TypeScript.API()),
          (api) => Effect.promise(() => api.close())
        )
        return { project, typescript }
      })
    ))
  let running = start()
  let dependencies: ReadonlyArray<string> = []
  const restart = () => {
    const previous = running
    running = start()
    return previous.dispose()
  }

  const transform = Effect.fnUntraced(function*(
    file: SourceFile
  ): Effect.fn.Return<TransformResult, BuildError, Compiler> {
    const { project, typescript } = yield* Compiler
    dependencies = project.watchedFiles.map(normalize)
    const [wrongOption] = project.optionDiagnostics
    if (wrongOption !== undefined) return yield* Effect.fail({ message: String(wrongOption) })
    const output = yield* project.transform(file.text, file.path)
    const [problem] = output.diagnostics
    if (problem !== undefined) {
      const { character, line } = file.positionAt(problem.span.start)
      const loc = { file: file.path, line: line + 1, column: character }
      return yield* Effect.fail({ message: problem.message, id: file.path, loc })
    }
    if (output.extension === ".json") {
      return { code: `export default ${output.text}`, moduleType: "js", map: { mappings: "" } }
    }
    const { outputText, sourceMapText } = yield* Effect.promise(() =>
      typescript.transpileModule(output.text, {
        fileName: `file${output.extension}`,
        compilerOptions: {
          jsx: TypeScript.JsxEmit.ReactJSX,
          ...emit,
          target: TypeScript.ScriptTarget.ESNext,
          module: TypeScript.ModuleKind.ESNext,
          sourceMap: true
        }
      })
    )
    const { mappings } = yield* Effect.orDie(decodeSourceMap(sourceMapText!))
    return {
      code: outputText.slice(0, outputText.lastIndexOf("//# sourceMappingURL=")),
      moduleType: "js",
      map: {
        sources: [file.path],
        sourcesContent: [file.text],
        mappings: SourceMap.encode(compose(mappings, output, file))
      }
    }
  })

  return {
    name: `content-mapper:${mapper.name}`,
    transform: {
      filter: { id: new RegExp.RegExp(`(?:${mapper.extensions.map(RegExp.escape).join("|")})$`) },
      handler(text, id) {
        return running.runPromise(Effect.result(transform(new SourceFile({ path: id, text })))).then((result) => {
          for (const dependency of dependencies) this.addWatchFile(dependency)
          return Result.isSuccess(result) ? result.success : this.error(result.failure)
        })
      }
    },
    // What the project layer read may have changed, so the next file starts over.
    watchChange: (id) => dependencies.includes(normalize(id)) ? restart() : Promise.resolve(),
    closeBundle: restart
  }
}
