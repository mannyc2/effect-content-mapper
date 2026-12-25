/**
 * The `mappings` of a source map, which say where each piece of generated code comes from.
 *
 * [ECMA-426](https://tc39.es/ecma426/) packs them into a string, and this module reads and writes it.
 *
 * **Example** (Reading them as part of the JSON around them)
 *
 * ```ts import.meta.vitest
 * import { Schema } from "effect"
 * import * as SourceMap from "effect-content-mapper/SourceMap"
 *
 * const Json = Schema.fromJsonString(Schema.Struct({ mappings: SourceMap.Mappings }))
 *
 * Schema.decodeSync(Json)(`{"mappings":"IAKQ"}`).mappings[0]?.originalLine // => 5
 * ```
 */
// oxlint-disable typescript/no-non-null-assertion -- all of these indices exist, and to check that takes time in the innermost loops
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import { EncodingError } from "effect/encoding/EncodingError"
import * as Order from "effect/Order"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as String from "effect/String"

/** Where a piece of generated code starts, and what it comes from. It ends at the next one. Everything counts from zero. */
export type Segment = Mapped | Unmapped

export interface Mapped {
  readonly line: number
  readonly column: number
  /** An index into the `sources` of the source map. */
  readonly source: number
  readonly originalLine: number
  readonly originalColumn: number
  /** An index into its `names`, for a piece that had another name. */
  readonly name?: number | undefined
}

/** Code that comes from no file, such as a helper that a compiler adds. */
export interface Unmapped {
  readonly line: number
  readonly column: number
  readonly source?: undefined
  readonly originalLine?: undefined
  readonly originalColumn?: undefined
  readonly name?: undefined
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const comma = 0x2c
const semicolon = 0x3b
const letters = encoder.encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")

/** The digit that each byte stands for: five bits of a number, and a sixth that says whether more follow. 64 is none. */
const digits = new Uint8Array(256).fill(64)
letters.forEach((letter, digit) => {
  digits[letter] = digit
})

/** Allocating a buffer takes longer than reading a small source map, so all that fit share this one. */
const shared = new Uint8Array(2 ** 20)

const byPlace = Order.combine(
  Order.mapInput(Order.Number, (_: Segment) => _.line),
  Order.mapInput(Order.Number, (_: Segment) => _.column)
)

/** Reads numbers one after the other. */
class Reader {
  readonly bytes: Uint8Array
  /** Where the next number starts. */
  position = 0

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  /**
   * Reads a number, and adds it to the one before. If the sum cannot be a place, the reader moves past the last byte.
   * Nothing can be read there, so {@link decode} only has to check how a segment ends.
   */
  next(previous: number): number {
    const { bytes } = this
    let end = this.position
    let number = 0
    let scale = 1
    let digit: number
    do {
      digit = digits[bytes[end++]!]!
      // Any number of zeros may follow, for which the scale becomes infinite.
      if ((digit & 31) !== 0) number += (digit & 31) * scale
      scale *= 32
    } while (digit & 32)
    // The lowest bit is the sign. Minus zero stands for the lowest number there is.
    const sum = (number & 1) === 0 ? previous + number / 2 : previous - ((number - 1) / 2 || 2 ** 31)
    this.position = digit < 32 && sum >= 0 && sum < 2 ** 31 ? end : bytes.length
    return sum
  }

  isAtSeparator(): boolean {
    const byte = this.bytes[this.position]
    return byte === comma || byte === semicolon
  }

  /** Moves past a separator, if it comes next. */
  skip(separator: number): boolean {
    const isNext = this.bytes[this.position] === separator
    if (isNext) this.position++
    return isNext
  }
}

/** Gives segments in the order of the generated code. Fails for anything the standard does not allow. */
export const decode = (mappings: string): Result.Result<ReadonlyArray<Segment>, EncodingError> => {
  const { length } = mappings
  const bytes = length < shared.length ? shared : new Uint8Array(length + 1)
  encoder.encodeInto(mappings, bytes)
  bytes[length] = semicolon

  const reader = new Reader(bytes)
  const segments: Array<Segment> = []
  let isSorted = true
  // All but the line are written as the difference to the segment before.
  let source = 0
  let originalLine = 0
  let originalColumn = 0
  let name = 0
  for (let line = 0; reader.position < length; line++) {
    if (reader.skip(semicolon)) continue
    let column = 0
    do {
      const start = reader.position
      const previous = column
      column = reader.next(previous)
      // Within a line, segments may go back.
      if (column < previous) isSorted = false
      if (reader.isAtSeparator()) {
        segments.push({ line, column })
        continue
      }
      source = reader.next(source)
      originalLine = reader.next(originalLine)
      originalColumn = reader.next(originalColumn)
      if (reader.isAtSeparator()) {
        segments.push({ line, column, source, originalLine, originalColumn })
        continue
      }
      name = reader.next(name)
      if (!reader.isAtSeparator()) return Result.fail(invalidSegment(mappings, start))
      segments.push({ line, column, source, originalLine, originalColumn, name })
    } while (reader.skip(comma))
    reader.skip(semicolon)
  }
  return Result.succeed(isSorted ? segments : Array.sort(segments, byPlace))
}

const invalidSegment = (mappings: string, start: number) => {
  const [segment] = String.split(String.slice(mappings, start, start + 40), /[,;]/)
  const message = `Invalid segment "${segment}" at ${start}`
  return new EncodingError({ module: "SourceMap", kind: "Decode", input: mappings, message })
}

/** Writes into the shared buffer, which becomes text whenever it is full. */
class Writer {
  text = ""
  end = 0

  /** Writes what separates a segment from the one before, and makes room for five numbers of up to seven digits. */
  separator(byte: number): void {
    if (this.end > shared.length - 36) this.flush()
    shared[this.end++] = byte
  }

  number(number: number): void {
    let end = this.end
    let rest = (number < 0 ? -number << 1 | 1 : number << 1) >>> 0
    while (rest > 31) {
      shared[end++] = letters[rest & 31 | 32]!
      rest >>>= 5
    }
    shared[end++] = letters[rest]!
    this.end = end
  }

  flush(): string {
    this.text += decoder.decode(shared.subarray(0, this.end))
    this.end = 0
    return this.text
  }
}

/** Takes segments in any order, and is fastest for that of the generated code. */
export const encode = (segments: ReadonlyArray<Segment>): string => {
  const writer = new Writer()
  let line = 0
  let column = 0
  let source = 0
  let originalLine = 0
  let originalColumn = 0
  let name = 0
  // With an iterator, writing a large source map takes up to twice as long.
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!
    if (segment.line < line) return encode(Array.sort(segments, byPlace))
    if (segment.line > line) {
      for (; line < segment.line; line++) writer.separator(semicolon)
      column = 0
    } else if (index > 0) writer.separator(comma)
    writer.number(segment.column - column)
    column = segment.column
    if (segment.source === undefined) continue
    writer.number(segment.source - source)
    source = segment.source
    writer.number(segment.originalLine - originalLine)
    originalLine = segment.originalLine
    writer.number(segment.originalColumn - originalColumn)
    originalColumn = segment.originalColumn
    if (segment.name === undefined) continue
    writer.number(segment.name - name)
    name = segment.name
  }
  return writer.flush()
}

/** The string in a source map, as segments. */
export const Mappings: Schema.Codec<ReadonlyArray<Segment>, string> = Schema.String.pipe(Schema.decodeTo(
  // Checking each segment again would take longer than reading them all.
  Schema.declare((input): input is ReadonlyArray<Segment> => Array.isArray(input)),
  SchemaTransformation.transformEffect({
    decode: (mappings, options) =>
      Effect.mapError(
        Effect.fromResult(decode(mappings)),
        ({ message }) => new SchemaIssue.InvalidValue({ message }, mappings, options)
      ),
    encode: (segments) => Effect.sync(() => encode(segments))
  })
))
