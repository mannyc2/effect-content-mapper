/**
 * The original file a mapper transforms, and the arithmetic of finding places in it.
 */
import * as Data from "effect/Data"
import * as Record from "effect/Record"
import * as Span from "./Span.ts"

/** A zero-based line and character, as editors and the Language Server Protocol count them. */
export interface Position {
  readonly line: number
  readonly character: number
}

/** A piece of a file that knows its place. */
export interface Excerpt extends Span.Span {
  readonly text: string
}

export interface Match extends Excerpt {
  /** A group that did not take part in the match is `undefined`, as in JavaScript's own matches. */
  readonly groups: { readonly [name: string]: Excerpt | undefined }
}

export class SourceFile extends Data.Class<{
  /** Absolute, with forward slashes. */
  readonly path: string
  readonly text: string
}> {
  #lineStarts: ReadonlyArray<number> | undefined
  #utf8Indices: ReadonlyArray<number> | undefined

  slice({ end, start }: Span.Span): string {
    return this.text.slice(start, end)
  }

  /**
   * Finds every match of a regular expression, in the whole file or in a part of it. Matches and their named groups know
   * their place.
   *
   * ```ts
   * for (const { groups: { name, value } } of file.matchAll(/^(?<name>\w+)=(?<value>.*)$/m)) {}
   * ```
   */
  matchAll(pattern: RegExp, within: Span.Span = Span.make(0, this.text.length)): ReadonlyArray<Match> {
    const flags = new Set([...pattern.flags, "g", "d"])
    const excerpt = ([start, end]: readonly [number, number]): Excerpt => {
      const span = Span.make(within.start + start, within.start + end)
      return { ...span, text: this.slice(span) }
    }
    return Array.from(this.slice(within).matchAll(new RegExp(pattern, [...flags].join(""))), ({ indices }) => ({
      ...excerpt(indices![0]!),
      groups: Record.map(
        indices!.groups ?? {},
        (range: readonly [number, number] | undefined) => range && excerpt(range)
      )
    }))
  }

  /**
   * Converts a line and character to an offset. A place past the end of a line or of the file becomes that end.
   *
   * Many parsers count from one: subtract one from their line, and from their column if it needs it.
   */
  offsetAt({ character, line }: Position): number {
    const start = this.#lines()[line] ?? this.text.length
    return start + Math.min(character, this.text.slice(start).search(/[\r\n]|$/))
  }

  positionAt(offset: number): Position {
    const starts = this.#lines()
    const line = countWhile(starts, (start) => start <= offset) - 1
    return { line, character: offset - starts[line]! }
  }

  /** Converts a UTF-8 byte offset, as parsers written in Rust, Go or C report, to a string index. */
  fromUtf8Offset(byteOffset: number): number {
    this.#utf8Indices ??= utf8Indices(this.text)
    return this.#utf8Indices[byteOffset] ?? this.text.length
  }

  /** Moves a span inside the file and off the middle of a character, for parsers that report errors after the end. */
  clamp({ end, start }: Span.Span): Span.Span {
    const from = this.#clampOffset(start)
    return Span.make(from, Math.max(from, this.#clampOffset(end)))
  }

  #clampOffset(offset: number): number {
    const index = Math.min(Math.max(Math.trunc(offset) || 0, 0), this.text.length)
    // The code point before is only this large at the first half of a character that takes two indices.
    return this.text.codePointAt(index - 1)! > 0xffff ? index - 1 : index
  }

  #lines(): ReadonlyArray<number> {
    return this.#lineStarts ??= [
      0,
      ...Array.from(this.text.matchAll(/\r\n|\n|\r/g), (lineBreak) => lineBreak.index + lineBreak[0].length)
    ]
  }
}

/** For each UTF-8 byte, the string index of the character it belongs to. */
const utf8Indices = (text: string): ReadonlyArray<number> => {
  const indices: Array<number> = []
  let index = 0
  for (const character of text) {
    const point = character.codePointAt(0)!
    const bytes = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
    for (let i = 0; i < bytes; i++) indices.push(index)
    index += character.length
  }
  return indices
}

/**
 * Counts the leading items that satisfy a predicate, by binary search. No item after the first that fails may satisfy it.
 *
 * @internal
 */
export const countWhile = <A>(items: ReadonlyArray<A>, predicate: (item: A) => boolean): number => {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (predicate(items[middle]!)) low = middle + 1
    else high = middle
  }
  return low
}
