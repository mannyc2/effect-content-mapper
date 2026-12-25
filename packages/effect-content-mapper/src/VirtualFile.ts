/**
 * What a transform produces: the TypeScript that stands in for an original file.
 */
import * as Data from "effect/Data"
import * as Code from "./Code.ts"
import { Diagnostic } from "./Diagnostic.ts"
import type { Extension, TransformResult } from "./Protocol.ts"
import type { SourceFile } from "./SourceFile.ts"

export class VirtualFile extends Data.Class<{
  readonly extension: Extension
  readonly code: Code.Code
  readonly diagnostics: ReadonlyArray<Diagnostic>
  readonly supplemental: ReadonlyArray<VirtualFile>
}> {
  /**
   * Reports syntax errors together with the code that could still be generated.
   *
   * Prefer this to failing when a parser recovers from errors. Files that import this one keep the exports it still has,
   * so one typo does not become an error in every importer.
   */
  withDiagnostics(diagnostics: ReadonlyArray<Diagnostic>): VirtualFile {
    return new VirtualFile({ ...this, diagnostics: [...this.diagnostics, ...diagnostics] })
  }

  /**
   * Adds files that belong to the same original file but cannot be imported, such as the script blocks of a page.
   *
   * Each has its own scope when it is a module. Imports in them resolve from the original file.
   */
  withSupplemental(files: ReadonlyArray<VirtualFile>): VirtualFile {
    // TypeScript knows no supplemental files of supplemental files, so they all belong to this one.
    const all = files.flatMap((file) => [file, ...file.supplemental])
    return new VirtualFile({ ...this, supplemental: [...this.supplemental, ...all] })
  }

  /** Computes every offset. Throws when a mapping points outside the file, which is a bug in the mapper. */
  render(file: SourceFile): TransformResult {
    const [main, ...supplemental] = [this, ...this.supplemental].map(({ code, extension }) => ({
      ...code.render(file),
      extension
    }))
    return {
      ...main!,
      supplemental,
      // TypeScript rejects a whole response, and with it every message, over one position past the end of the file.
      diagnostics: [this, ...this.supplemental].flatMap((_) => _.diagnostics).map(({ code, message, span }) =>
        new Diagnostic({ code, message, span: file.clamp(span) })
      )
    }
  }
}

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
