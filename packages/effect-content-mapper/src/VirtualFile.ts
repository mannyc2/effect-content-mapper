/**
 * What a transform produces: the TypeScript that stands in for an original file.
 *
 * **Example** (Returning what could be generated together with what is wrong)
 *
 * ```ts import.meta.vitest
 * import { Diagnostic, SourceFile, VirtualFile } from "effect-content-mapper"
 * import { Result } from "effect"
 *
 * const file = new SourceFile.SourceFile({ path: "/a.txt", text: "ok ???" })
 * const [ok, junk] = file.matchAll(/\S+/)
 * const output = VirtualFile.ts`export const ${ok!} = true`.pipe(
 *   VirtualFile.withDiagnostics([Diagnostic.make("Not a name", junk!)])
 * )
 *
 * Result.map(VirtualFile.render(output, file), (_) => _.text) // => Result.succeed("export const ok = true")
 * ```
 */
import * as Array from "effect/Array"
import * as Data from "effect/Data"
import { dual } from "effect/Function"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Code from "./Code.ts"
import { Diagnostic } from "./Diagnostic.ts"
import type { MappedCode } from "./Mapping.ts"
import type { SourceFile } from "./SourceFile.ts"

/** How TypeScript parses generated code. */
export const Extension = Schema.Literals([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".json"])
export type Extension = typeof Extension.Type

export class VirtualFile extends Data.Class<{
  readonly extension: Extension
  readonly code: Code.Code
  /** What is wrong with the original file. */
  readonly diagnostics: ReadonlyArray<Diagnostic>
  /** More files made from the same original. */
  readonly supplemental: ReadonlyArray<VirtualFile>
}> {}

export const make = (extension: Extension, code: Code.Code): VirtualFile =>
  new VirtualFile({ extension, code, diagnostics: [], supplemental: [] })

/**
 * Creates a TypeScript file from a template.
 *
 * ```ts
 * VirtualFile.ts`export default ${value} as const`
 * ```
 *
 * Code without an `import` or `export` is a script, and its declarations are global.
 */
export const ts = (...template: Parameters<typeof Code.make>): VirtualFile => make(".ts", Code.make(...template))

/** Creates a TypeScript file with JSX from a template. */
export const tsx = (...template: Parameters<typeof Code.make>): VirtualFile => make(".tsx", Code.make(...template))

/**
 * Reports syntax errors together with the code that could still be generated.
 *
 * Prefer this to failing when a parser recovers from errors. Files that import this one keep the exports it still has, so
 * one typo does not become an error in every importer.
 */
export const withDiagnostics: {
  (diagnostics: ReadonlyArray<Diagnostic>): (self: VirtualFile) => VirtualFile
  (self: VirtualFile, diagnostics: ReadonlyArray<Diagnostic>): VirtualFile
} = dual(
  2,
  ({ code, diagnostics, extension, supplemental }: VirtualFile, more: ReadonlyArray<Diagnostic>): VirtualFile =>
    new VirtualFile({ extension, code, supplemental, diagnostics: [...diagnostics, ...more] })
)

/**
 * Adds files that belong to the same original file but cannot be imported, such as the script blocks of a page.
 *
 * Each has its own scope when it is a module. Imports in them resolve from the original file.
 */
export const withSupplemental: {
  (files: ReadonlyArray<VirtualFile>): (self: VirtualFile) => VirtualFile
  (self: VirtualFile, files: ReadonlyArray<VirtualFile>): VirtualFile
} = dual(
  2,
  ({ code, diagnostics, extension, supplemental }: VirtualFile, files: ReadonlyArray<VirtualFile>): VirtualFile => {
    // TypeScript knows no supplemental files of supplemental files, so they all belong to this one.
    const all = Array.flatMap(files, (file) => [file, ...file.supplemental])
    return new VirtualFile({ extension, code, diagnostics, supplemental: [...supplemental, ...all] })
  }
)

/** One file as TypeScript gets it. */
export interface RenderedFile extends MappedCode {
  readonly extension: Extension
}

/** Everything a transform produced, as TypeScript gets it. */
export interface Rendered extends RenderedFile {
  readonly supplemental: ReadonlyArray<RenderedFile>
  readonly diagnostics: ReadonlyArray<Diagnostic>
}

/** Works out where every piece of code is. */
export const render: {
  (file: SourceFile): (self: VirtualFile) => Result.Result<Rendered, Code.RenderError>
  (self: VirtualFile, file: SourceFile): Result.Result<Rendered, Code.RenderError>
} = dual(2, (self: VirtualFile, file: SourceFile): Result.Result<Rendered, Code.RenderError> =>
  Result.gen(function*() {
    const main = yield* renderOne(self, file)
    const supplemental = yield* Result.all(Array.map(self.supplemental, (_) => renderOne(_, file)))
    // TypeScript rejects a whole response, and with it every message, over one position past the end of the file.
    const diagnostics = Array.map(
      Array.flatMap([self, ...self.supplemental], (_) => _.diagnostics),
      ({ code, message, span }) => new Diagnostic({ code, message, span: file.clamp(span) })
    )
    return { ...main, supplemental, diagnostics }
  }))

const renderOne = ({ code, extension }: VirtualFile, file: SourceFile): Result.Result<RenderedFile, Code.RenderError> =>
  Result.map(Code.render(code, file), (rendered) => ({ ...rendered, extension }))
