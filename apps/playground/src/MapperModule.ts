/**
 * The module that someone writes in the page: compiling it, running it, and finding the place of its mistakes.
 */
import * as Effects from "effect"
import { Array, Cause, type FileSystem, Formatter, Layer, type Path, Predicate, Record, Result, String } from "effect"
import * as Library from "effect-content-mapper"
import { type ContentMapper, SourceFile, Span } from "effect-content-mapper"
import { transform } from "sucrase"
import type { Problem } from "./Project.ts"

export interface MapperModule {
  readonly file: SourceFile.SourceFile
  /** Has the same lines as the file. */
  readonly javaScript: string
}

/** Fails for a syntax error. Types are removed, and not checked. */
export const compile = (text: string): Result.Result<MapperModule, Problem> => {
  const file = new SourceFile.SourceFile({ path: "mapper.ts", text })
  return Result.try({
    try: () => {
      const { code } = transform(text, { transforms: ["typescript", "imports"], disableESTransforms: true })
      return { file, javaScript: code }
    },
    catch: (error) => {
      const start = Predicate.hasProperty(error, "pos") && Predicate.isNumber(error.pos) ? error.pos : 0
      const [word] = file.matchAll(/\w+|[^]/, Span.make(Math.min(start, text.length - 1), text.length))
      // The message ends with a line and a column.
      return problemAt(word, String.replace(messageOf(error), / \(\d+:\d+\)$/, ""))
    }
  })
}

/** Takes the values of one `console.log`. */
export type Print = (values: ReadonlyArray<unknown>) => void

export interface Loaded {
  readonly mapper: ContentMapper.Any
  readonly layer: Layer.Layer<ContentMapper.Handler<string>, object | string, FileSystem.FileSystem | Path.Path>
}

/** Runs the module, and finds the mapper and the layer that it exports. */
export const load = (module: MapperModule, print: Print): Result.Result<Loaded, Problem> =>
  Result.gen(function*() {
    const exported = yield* Result.try({
      try: () => evaluate(module, print),
      catch: (error) => describeCrash(module, error)
    })
    const mapper = yield* findExport(exported, isMapper, "a mapper, which ContentMapper.make makes")
    const layer = yield* findExport(exported, isLayer, "its layer, which toLayer makes")
    return { mapper, layer }
  })

const findExport = <A>(
  exported: ReadonlyArray<unknown>,
  isIt: Predicate.Refinement<unknown, A>,
  what: string
): Result.Result<A, Problem> =>
  Result.fromOption(
    Array.findFirst(exported, isIt),
    () => problemAt(undefined, `This module has to export ${what}.`)
  )

const isMapper = (value: unknown): value is ContentMapper.Any =>
  Predicate.hasProperty(value, "toLayer") && Predicate.hasProperty(value, "Handler")

const isLayer = (value: unknown): value is Loaded["layer"] => Layer.isLayer(value)

/** Finds the line that an error comes from, which its trace knows. */
export const describeCrash = ({ file }: MapperModule, error: unknown): Problem => {
  const trace = error instanceof Error ? error.stack ?? "" : ""
  const [, line = NaN] = /mapper\.ts:(\d+)/.exec(trace) ?? []
  const lines = file.matchAll(/^[ \t]*(?<code>.*)$/m)
  // Traces count from one, and `evaluate` puts a line in front.
  return problemAt(lines[Number(line) - 2]?.groups["code"], messageOf(error))
}

const problemAt = (place: SourceFile.Excerpt | undefined, message: string): Problem => ({
  part: "mapper",
  message,
  span: place === undefined ? null : Span.make(place.start, place.end)
})

export const messageOf = (error: unknown) => error instanceof Error ? error.message : Formatter.format(error)

/** Runs a CommonJS module, and returns what it exports. */
const evaluate = ({ javaScript }: MapperModule, print: Print): ReadonlyArray<unknown> => {
  const exported: { [name: string]: unknown } = {}
  const log = (...values: ReadonlyArray<unknown>) => print(values)
  const console = { debug: log, dir: log, error: log, info: log, log, trace: log, warn: log }
  // The last line is the name of the module in traces.
  const code = `(function(require, exports, console) {\n${javaScript}\n})\n//# sourceURL=mapper.ts`
  // oxlint-disable-next-line no-eval -- this is what the page is for
  const run: (...parameters: ReadonlyArray<unknown>) => void = (0, eval)(code)
  run(findModule, exported, console)
  return Record.values(exported)
}

const entryPoints: { readonly [name: string]: { readonly [name: string]: unknown } } = {
  "effect": Effects,
  "effect-content-mapper": Library
}

/** Finds what a mapper imports, such as `effect` or `effect/Array`. */
const findModule = (name: string): unknown => {
  const [, entryPoint = "", module] = /^([\w-]+)(?:\/(\w+))?$/.exec(name) ?? []
  const exported = entryPoints[entryPoint]
  const found = module === undefined ? exported : exported?.[module]
  if (found !== undefined) return found
  // oxlint-disable-next-line effect/noThrowStatement -- the module that imports it is no effect
  throw new Cause.IllegalArgumentError(
    `"${name}" is not here. A mapper can import from effect and effect-content-mapper.`
  )
}
