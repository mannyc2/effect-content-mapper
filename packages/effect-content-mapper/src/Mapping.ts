/**
 * Where pieces of generated code come from in the original file.
 *
 * `Code` makes mappings, and TypeScript uses them to move errors, hover and edits from one file to the other. This module
 * is for tools that do the same without TypeScript.
 */
import * as Array from "effect/Array"
import { dual } from "effect/Function"
import * as Option from "effect/Option"
import * as String from "effect/String"
import type { Diagnostic } from "./Diagnostic.ts"
import type { Features } from "./Features.ts"
import { editorLineEnding } from "./internal/lines.ts"
import { countWhile } from "./internal/search.ts"
import { SourceFile } from "./SourceFile.ts"
import type { Span } from "./Span.ts"

/**
 * - `verbatim`: both sides are the same text, so each character has its place and edits can be written back
 * - `atom`: generated code that stands for a part of the original as a whole
 * - `alias`: a generated name for something the original calls by another name, which errors show
 */
export type Kind = "verbatim" | "atom" | "alias"

/** A piece of generated code, and the part of the original file behind it. */
export interface Mapping {
  readonly kind: Kind
  readonly generated: Span
  readonly original: Span
  readonly features: Features
}

/** Generated code whose type errors are hidden. */
export interface HiddenErrors {
  readonly generated: Span
  /** Reported when there were no errors to hide. */
  readonly unused: Diagnostic | undefined
}

/** Generated code that knows where it comes from. Its mappings are in the order of the code and do not overlap. */
export interface MappedCode {
  readonly text: string
  readonly mappings: ReadonlyArray<Mapping>
  readonly hiddenErrors: ReadonlyArray<HiddenErrors>
}

/**
 * Finds where a character of generated code comes from. It is nothing for code that the mapper made up, and the start of
 * the original for an atom or an alias.
 *
 * ```ts import.meta.vitest
 * import { Option } from "effect"
 * import { Features, Mapping } from "effect-content-mapper"
 *
 * const mappings: ReadonlyArray<Mapping.Mapping> = [
 *   { kind: "verbatim", generated: { start: 4, end: 8 }, original: { start: 20, end: 24 }, features: Features.all }
 * ]
 *
 * Mapping.originalOffset(mappings, 6) // => Option.some(22)
 * Mapping.originalOffset(mappings, 0) // => Option.none()
 * ```
 */
export const originalOffset: {
  (offset: number): (mappings: ReadonlyArray<Mapping>) => Option.Option<number>
  (mappings: ReadonlyArray<Mapping>, offset: number): Option.Option<number>
} = dual(
  2,
  (mappings: ReadonlyArray<Mapping>, offset: number): Option.Option<number> =>
    Array.get(mappings, countWhile(mappings, ({ generated }) => generated.end <= offset)).pipe(
      Option.filter(({ generated }) => generated.start <= offset),
      Option.map(({ generated, kind, original }) =>
        original.start + (kind === "verbatim" ? offset - generated.start : 0)
      )
    )
)

/**
 * Prints generated code with a marker under every mapping, which makes a good snapshot.
 *
 * ```text
 * export const PORT = Config.Int("PORT")
 *              ^^^^ 1:0 PORT
 * ```
 *
 * The marker says the original line and column, both counted from zero, and the original text. A mapping that is not
 * verbatim says so.
 */
export const annotate: {
  (file: SourceFile): (self: Pick<MappedCode, "text" | "mappings">) => string
  (self: Pick<MappedCode, "text" | "mappings">, file: SourceFile): string
} = dual(2, ({ mappings, text }: Pick<MappedCode, "text" | "mappings">, file: SourceFile): string => {
  const generated = new SourceFile({ path: file.path, text })
  const mark = (mapping: Mapping) => {
    const { character } = generated.positionAt(mapping.generated.start)
    const [firstLine] = lines(generated.slice(mapping.generated))
    const place = file.positionAt(mapping.original.start)
    const original = String.replaceAll(String.replaceAll(file.slice(mapping.original), "\r", "\\r"), "\n", "\\n")
    return String.repeat(" ", character) + String.repeat("^", firstLine.length || 1) +
      ` ${place.line}:${place.character} ${original}${mapping.kind === "verbatim" ? "" : ` (${mapping.kind})`}`
  }
  const marks = Array.groupBy(mappings, (_) => `${generated.positionAt(_.generated.start).line}`)
  return Array.join(
    Array.flatMap(lines(text), (line, index) => [line, ...Array.map(marks[`${index}`] ?? [], mark)]),
    "\n"
  )
})

const lines = (text: string) => String.split(text, editorLineEnding)
