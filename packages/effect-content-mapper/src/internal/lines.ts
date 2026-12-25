/** Finds lines and columns in a text. */
import * as Array from "effect/Array"
import { matches } from "./matches.ts"
import { countWhile } from "./search.ts"

/** What ends a line for editors, and in the Language Server Protocol. */
export const editorLineEnding = /\r\n|\n|\r/g

/** What ends a line in JavaScript and in its source maps, which is more. */
export const javaScriptLineEnding = /\r\n|[\n\r\u2028\u2029]/g

/** The offset where each line starts. */
export type LineStarts = Array.NonEmptyReadonlyArray<number>

export const lineStarts = (text: string, lineEnding: RegExp): LineStarts =>
  Array.prepend(Array.map(matches(text, lineEnding), (match) => match.index + match[0].length), 0)

/** The line an offset is on, and how far into it. Both count from zero. */
export const positionAt = (starts: LineStarts, offset: number) => {
  const line = countWhile(starts, (start) => start <= offset) - 1
  return { line, character: offset - Array.getUnsafe(starts, line) }
}
