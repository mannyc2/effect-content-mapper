/**
 * Compiles the TypeScript a mapper generated, so that it still leads to the original file.
 */
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as String from "effect/String"
import * as TypeScript from "typescript/async"
import * as Mapping from "../Mapping.ts"
import type { SourceFile } from "../SourceFile.ts"
import * as SourceMap from "../SourceMap.ts"
import type { RenderedFile } from "../VirtualFile.ts"
import * as Lines from "./lines.ts"

export type CompilerOptions = TypeScript.TranspileOptions["compilerOptions"]

export interface Compiled {
  readonly code: string
  /** Those of a source map with the original file as its only source. */
  readonly mappings: string
}

/** Starts TypeScript, which runs in a process of its own, and stops it with the scope. */
export const makeCompile = Effect.fnUntraced(function*(compilerOptions: CompilerOptions) {
  const typescript = yield* Effect.acquireRelease(
    Effect.sync(() => new TypeScript.API()),
    (api) => Effect.promise(() => api.close())
  )
  return Effect.fnUntraced(function*(output: RenderedFile, file: SourceFile): Effect.fn.Return<Compiled> {
    const { outputText, sourceMapText } = yield* Effect.promise(() =>
      typescript.transpileModule(output.text, {
        fileName: `file${output.extension}`,
        compilerOptions: {
          jsx: TypeScript.JsxEmit.ReactJSX,
          ...compilerOptions,
          target: TypeScript.ScriptTarget.ESNext,
          module: TypeScript.ModuleKind.ESNext,
          sourceMap: true
        }
      })
    )
    const { mappings } = yield* Effect.orDie(decodeSourceMap(sourceMapText))
    return {
      code: String.replace(outputText, /\/\/# sourceMappingURL=.*$/, ""),
      mappings: SourceMap.encode(compose(mappings, output, file))
    }
  })
})

const decodeSourceMap = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ mappings: SourceMap.Mappings }))
)

/**
 * Takes JavaScript from its place in the generated TypeScript to its place in the original file. What the mapper made
 * up has none.
 */
const compose = (
  segments: ReadonlyArray<SourceMap.Segment>,
  { mappings, text }: Mapping.MappedCode,
  file: SourceFile
): ReadonlyArray<SourceMap.Segment> => {
  const lineStarts = Lines.lineStarts(text, Lines.javaScriptLineEnding)
  return Array.map(segments, (segment) => {
    const { column, line } = segment
    if (segment.source === undefined) return { line, column }
    const offset = Array.getUnsafe(lineStarts, segment.originalLine) + segment.originalColumn
    return Option.match(Mapping.originalOffset(mappings, offset), {
      onNone: () => ({ line, column }),
      onSome: (originalOffset) => {
        const { character: originalColumn, line: originalLine } = file.positionAt(originalOffset)
        return { line, column, source: 0, originalLine, originalColumn }
      }
    })
  })
}
