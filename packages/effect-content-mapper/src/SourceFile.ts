/**
 * The original file a mapper transforms, and the arithmetic of finding places in it.
 */
import * as Array from "effect/Array"
import * as Data from "effect/Data"
import * as Number from "effect/Number"
import * as Option from "effect/Option"
import * as Record from "effect/Record"
import * as String from "effect/String"
import * as Lines from "./internal/lines.ts"
import { matches } from "./internal/matches.ts"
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
  #lineStarts: Lines.LineStarts | undefined
  #utf8Indices: ReadonlyArray<number> | undefined

  slice({ end, start }: Span.Span): string {
    return String.slice(this.text, start, end)
  }

  /**
   * Finds every match of a regular expression, in the whole file or in a part of it. Matches and their named groups know
   * their place.
   *
   * **Example** (Finding names and values)
   *
   * ```ts import.meta.vitest
   * import { SourceFile } from "effect-content-mapper"
   *
   * const file = new SourceFile.SourceFile({ path: "/app.env", text: "PORT=3000\nHOST=::1" })
   *
   * const names = file.matchAll(/^(?<name>\w+)=/m).map((match) => match.groups["name"])
   * names // => [{ start: 0, end: 4, text: "PORT" }, { start: 10, end: 14, text: "HOST" }]
   * ```
   */
  matchAll(pattern: RegExp, within: Span.Span = Span.make(0, this.text.length)): ReadonlyArray<Match> {
    const flags = Array.join(Array.dedupe(String.split(`${pattern.flags}gd`, "")), "")
    const excerpt = ([start, end]: readonly [start: number, end: number]): Excerpt => {
      const place = { start: within.start + start, end: within.start + end }
      return { ...place, text: this.slice(place) }
    }
    return Array.map(matches(this.slice(within), new RegExp(pattern, flags)), (match) => {
      const whole = excerpt([match.index, match.index + match[0].length])
      const groups: { readonly [name: string]: readonly [start: number, end: number] | undefined } =
        match.indices?.groups ?? {}
      return { ...whole, groups: Record.map(groups, (range) => range && excerpt(range)) }
    })
  }

  /**
   * Converts a line and character to an offset. A place past the end of a line or of the file becomes that end.
   *
   * Many parsers count from one: subtract one from their line, and from their column if it needs it.
   */
  offsetAt({ character, line }: Position): number {
    const start = Option.getOrElse(Array.get(this.#lines(), line), () => this.text.length)
    const length = String.search(String.slice(this.text, start), /[\r\n]|$/)
    return start + Math.min(character, Option.getOrThrow(length))
  }

  positionAt(offset: number): Position {
    return Lines.positionAt(this.#lines(), offset)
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
    const index = Number.clamp(Math.trunc(offset), { minimum: 0, maximum: this.text.length })
    // The code point before is only this large at the first half of a character that takes two indices.
    const isInside = Option.exists(String.codePointAt(this.text, index - 1), (codePoint) => codePoint > 0xffff)
    return isInside ? index - 1 : index
  }

  #lines(): Lines.LineStarts {
    return this.#lineStarts ??= Lines.lineStarts(this.text, Lines.editorLineEnding)
  }
}

const encoder = new TextEncoder()

/** For each UTF-8 byte, the string index of the character it belongs to. */
const utf8Indices = (text: string): ReadonlyArray<number> => {
  let index = 0
  let next = 0
  return Array.map(Array.fromIterable(encoder.encode(text)), (byte) => {
    const startsCharacter = (byte & 0b11000000) !== 0b10000000
    if (startsCharacter) {
      index = next
      // Characters of four bytes take two indices in a string, and all others one.
      next += byte < 0b11110000 ? 1 : 2
    }
    return index
  })
}
