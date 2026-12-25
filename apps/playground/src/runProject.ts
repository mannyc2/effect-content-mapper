/**
 * Gives someone's file to the mapper that they wrote.
 */
import { Array, Effect, ErrorReporter, FileSystem, Formatter, Layer, Logger, Path, Predicate, String } from "effect"
import { ContentMapperClient } from "effect-content-mapper"
import { compile, describeCrash, load, type Loaded, type MapperModule, messageOf, type Print } from "./MapperModule.ts"
import type { GeneratedFile, Output, Problem, Project } from "./Project.ts"

/** Runs a project. Whatever goes wrong is part of the result. */
export const runProject = Effect.fnUntraced(function*(project: Project): Effect.fn.Return<Output> {
  const printed: Array<string> = []
  const print: Print = (values) => {
    printed.push(Array.join(
      Array.map(values, (value) => Predicate.isString(value) ? value : Formatter.format(value)),
      " "
    ))
  }
  const logger = Logger.make(({ message }) => print(Array.ensure(message)))
  const result = yield* Effect.fromResult(compile(project.mapper)).pipe(
    Effect.flatMap((module) => run(project, module, print)),
    Effect.catch((problem) => Effect.succeed({ files: [], problems: [problem] })),
    Effect.provideService(Logger.CurrentLoggers, new Set([logger]))
  )
  return { ...result, printed }
})

const run = Effect.fnUntraced(function*(project: Project, module: MapperModule, print: Print) {
  const loaded = yield* Effect.fromResult(load(module, print))
  const crashes: Array<Problem> = []
  const reporter = ErrorReporter.make(({ error }) => {
    crashes.push(describeCrash(module, error))
  })
  const { optionDiagnostics, output } = yield* transform(loaded, project).pipe(
    Effect.provideService(ErrorReporter.CurrentErrorReporters, new Set([reporter]))
  )
  return {
    files: Array.map([output, ...output.supplemental], ({ extension, mappings, text }, index): GeneratedFile => ({
      name: `${project.fileName}${index === 0 ? "" : ` (${index + 1})`}${extension}`,
      text,
      mappings
    })),
    // TypeScript shows a crash in the file. Here its place in the mapper is known.
    problems: Array.isArrayNonEmpty(crashes) ? crashes : [
      ...Array.map(optionDiagnostics, (problem): Problem => ({
        part: "options",
        message: problem.toString(),
        span: null
      })),
      ...Array.map(output.diagnostics, ({ message, span }): Problem => ({ part: "text", message, span }))
    ]
  }
})

const transform = Effect.fnUntraced(function*({ layer, mapper }: Loaded, { fileName, options, text }: Project) {
  if (!Array.some(mapper.extensions, (extension) => String.endsWith(fileName, extension))) {
    const message = `This mapper is for ${Array.join(mapper.extensions, " and ")} files. Rename this one.`
    return yield* Effect.fail<Problem>({ part: "text", message, span: null })
  }
  const settings = { options: yield* parseOptions(options) }
  const opened = yield* ContentMapperClient.open(mapper, Layer.provide(layer, noFiles), settings)
  return {
    optionDiagnostics: opened.optionDiagnostics,
    output: yield* opened.transform(text, `/project/src/${fileName}`)
  }
}, Effect.scoped)

/** There are no other files in the page, so a mapper that wants to read one finds nothing. */
const noFiles = Layer.merge(Path.layer, FileSystem.layerNoop({}))

const parseOptions = (json: string) =>
  String.isEmpty(String.trim(json)) ? Effect.undefined : Effect.try({
    // oxlint-disable-next-line effecttsgo/global-json-in-effect -- its message says where the mistake is
    try: (): unknown => JSON.parse(json),
    catch: (error): Problem => ({ part: "options", message: messageOf(error), span: null })
  })
