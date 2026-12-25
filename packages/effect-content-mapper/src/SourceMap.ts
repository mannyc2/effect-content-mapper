/**
 * The `mappings` of a source map, which say where each piece of generated code comes from.
 *
 * [ECMA-426](https://tc39.es/ecma426/) packs them into a string, and this module reads and writes it. {@link Mappings}
 * does so as part of the JSON around it:
 *
 * ```ts
 * const SourceMapJson = Schema.fromJsonString(Schema.Struct({ mappings: SourceMap.Mappings }))
 * ```
 */
import * as Arr from "effect/Array"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import { EncodingError } from "effect/encoding/EncodingError"
import * as Order from "effect/Order"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"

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

/** The last number that {@link readNumber} read. Returning an object with both results is slow until V8 optimizes it. */
let value = 0

/**
 * Reads a number, adds it to `previous`, which gives {@link value}, and returns where it ends. If the value cannot be a
 * place, that is past the last byte. Nothing can be read there, so {@link decode} only checks how a segment ends.
 */
const readNumber = (bytes: Uint8Array, start: number, previous: number): number => {
  let end = start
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
  value = (number & 1) === 0 ? previous + number / 2 : previous - ((number - 1) / 2 || 2 ** 31)
  return digit < 32 && value >= 0 && value < 2 ** 31 ? end : bytes.length
}

const isSeparator = (byte: number | undefined) => byte === comma || byte === semicolon

const byPlace = Order.combine(
  Order.mapInput(Order.Number, (_: Segment) => _.line),
  Order.mapInput(Order.Number, (_: Segment) => _.column)
)

/** Gives segments in the order of the generated code. Fails for anything the standard does not allow. */
export const decode = (mappings: string): Result.Result<ReadonlyArray<Segment>, EncodingError> => {
  const { length } = mappings
  const bytes = length < shared.length ? shared : new Uint8Array(length + 1)
  encoder.encodeInto(mappings, bytes)
  bytes[length] = semicolon

  const segments: Array<Segment> = []
  let isSorted = true
  // All but the line are written as the difference to the segment before.
  let source = 0
  let originalLine = 0
  let originalColumn = 0
  let name = 0
  for (let line = 0, start = 0; start < length; line++) {
    if (bytes[start] === semicolon) {
      start++
      continue
    }
    let column = 0
    do {
      let end = readNumber(bytes, start, column)
      // Within a line, segments may go back.
      if (value < column) isSorted = false
      column = value
      if (isSeparator(bytes[end])) segments.push({ line, column })
      else {
        end = readNumber(bytes, end, source)
        source = value
        end = readNumber(bytes, end, originalLine)
        originalLine = value
        end = readNumber(bytes, end, originalColumn)
        originalColumn = value
        if (isSeparator(bytes[end])) segments.push({ line, column, source, originalLine, originalColumn })
        else {
          end = readNumber(bytes, end, name)
          name = value
          if (!isSeparator(bytes[end])) {
            const [segment] = mappings.slice(start, start + 40).split(/[,;]/)
            const message = `Invalid segment "${segment}" at ${start}`
            return Result.fail(new EncodingError({ module: "SourceMap", kind: "Decode", input: mappings, message }))
          }
          segments.push({ line, column, source, originalLine, originalColumn, name })
        }
      }
      start = end + 1
    } while (bytes[start - 1] === comma)
  }
  return Result.succeed(isSorted ? segments : Arr.sort(segments, byPlace))
}

/** Writes a number into the shared buffer, and returns where it ends. */
const writeNumber = (start: number, number: number): number => {
  let end = start
  let rest = (number < 0 ? -number << 1 | 1 : number << 1) >>> 0
  while (rest > 31) {
    shared[end++] = letters[rest & 31 | 32]!
    rest >>>= 5
  }
  shared[end++] = letters[rest]!
  return end
}

/** Takes segments in the order of the generated code. */
export const encode = (segments: ReadonlyArray<Segment>): string => {
  let mappings = ""
  let end = 0
  let line = 0
  let column = 0
  let source = 0
  let originalLine = 0
  let originalColumn = 0
  let name = 0
  // With an iterator, writing a large source map takes up to twice as long.
  let next = 0
  while (next < segments.length) {
    // A comma and five numbers of up to seven digits must fit.
    if (end > shared.length - 36) {
      mappings += decoder.decode(shared.subarray(0, end))
      end = 0
    }
    const segment = segments[next]!
    if (segment.line > line) {
      shared[end++] = semicolon
      line++
      column = 0
      continue
    }
    if (segment.line < line) throw new Cause.IllegalArgumentError("Segments are not in the order of the generated code")
    if (next > 0 && segments[next - 1]!.line === line) shared[end++] = comma
    next++
    end = writeNumber(end, segment.column - column)
    column = segment.column
    if (segment.source === undefined) continue
    end = writeNumber(end, segment.source - source)
    source = segment.source
    end = writeNumber(end, segment.originalLine - originalLine)
    originalLine = segment.originalLine
    end = writeNumber(end, segment.originalColumn - originalColumn)
    originalColumn = segment.originalColumn
    if (segment.name === undefined) continue
    end = writeNumber(end, segment.name - name)
    name = segment.name
  }
  return mappings + decoder.decode(shared.subarray(0, end))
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
