import { describe, it } from "@effect/vitest"
import spec from "@tc39/source-map-tests/interpreting/source-map-spec.json" with { type: "json" }
import { Arbitrary, Cause, Effect, Equal, Option, Result, Schema } from "effect"
import * as SourceMap from "effect-content-mapper/SourceMap"
import { EncodingError } from "effect/encoding/EncodingError"
import { Assert } from "effect/testing"

const decode = (mappings: string) => Result.getOrThrow(SourceMap.decode(mappings))

/** The tests that TC39 publishes for ECMA-426, as far as they are about `mappings` and not about what is around it. */
const published = spec.tests.flatMap(({ name, sourceMapFile, sourceMapIsValid, testActions }) => {
  const { mappings, names, sources } = JSON.parse(sourceMapFile.content)
  return typeof mappings === "string" && /^((in)?valid)?(vlq|mapping|basic)/i.test(name) && !/OutOfBounds$/.test(name)
    ? [{ name, mappings, names, sources, sourceMapIsValid, testActions }]
    : []
})

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** The simplest decoder there can be, to compare with. Gives nothing if something is wrong. */
const decodeSimply = (mappings: string): ReadonlyArray<SourceMap.Segment> | undefined => {
  const segments: Array<SourceMap.Segment> = []
  const fields: [number, number, number, number, number] = [0, 0, 0, 0, 0]
  for (const [line, text] of mappings.split(";").entries()) {
    fields[0] = 0
    for (const segment of text === "" ? [] : text.split(",")) {
      const parts = segment.match(/[g-z0-9+/]*[A-Za-f]/g) ?? []
      if (parts.join("") !== segment || ![1, 4, 5].includes(parts.length)) return undefined
      for (const [field, digits] of parts.entries()) {
        const number = Array.from(digits).reduceRight((rest, digit) => rest * 32 + letters.indexOf(digit) % 32, 0)
        fields[field]! += number % 2 === 0 ? number / 2 : -(Math.floor(number / 2) || 2 ** 31)
        if (number >= 2 ** 32 || fields[field]! < 0 || fields[field]! >= 2 ** 31) return undefined
      }
      const [column, source, originalLine, originalColumn, name] = fields
      segments.push({
        line,
        column,
        ...(parts.length > 1 && { source, originalLine, originalColumn }),
        ...(parts.length > 4 && { name })
      })
    }
  }
  return segments.sort((a, b) => a.line - b.line || a.column - b.column)
}

/** Pieces of source maps in any order, many of which are wrong together or on their own. */
const Pieces = Schema.Array(
  Schema.Literals("A AAAA AACA AADAA C D gB ggggggggA +/////D , , , ; ; ; B g ggggggE = é".split(" "))
)

const Place = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 31 - 1 }))

/** Segments in the order of the generated code. */
const segments = Arbitrary.map(
  Arbitrary.schema(Schema.Array(Schema.Struct({
    lines: Schema.Literals([0, 0, 0, 1, 3]),
    column: Place,
    original: Schema.UndefinedOr(Schema.Struct({
      source: Place,
      originalLine: Place,
      originalColumn: Place,
      name: Schema.optionalKey(Place)
    }))
  }))),
  (steps) => {
    let line = 0
    const segments = steps.map(({ column, lines, original }): SourceMap.Segment => ({
      line: line += lines,
      column,
      ...original
    }))
    return segments.sort((a, b) => a.line - b.line || a.column - b.column)
  }
)

describe("decode", () => {
  it("accepts and refuses what the standard's tests do", () => {
    Assert.equals(
      published.filter(({ mappings }) => Result.isSuccess(SourceMap.decode(mappings))).map((_) => _.name),
      published.filter((_) => _.sourceMapIsValid).map((_) => _.name)
    )
    Assert.isTrue(published.length >= 39)
  })

  it("finds the places that the standard's tests look up", () => {
    const lookups = published.flatMap(({ mappings, names, sources, testActions }) =>
      testActions.flatMap((action) => {
        if (action.actionType !== "checkMapping") return []
        const { generatedColumn, generatedLine, mappedName, originalColumn, originalLine, originalSource } = action
        const segment = decode(mappings).findLast((_) => _.line === generatedLine && _.column <= generatedColumn)!
        const found = segment.source === undefined
          ? [null, null, null, null]
          : [sources[segment.source], segment.originalLine, segment.originalColumn, names[segment.name ?? -1] ?? null]
        return [{ found, expected: [originalSource, originalLine, originalColumn, mappedName ?? null] }]
      })
    )
    Assert.equals(lookups.map((_) => _.found), lookups.map((_) => _.expected))
    Assert.isTrue(lookups.length > 20)
  })

  it.prop("agrees with the simplest decoder there can be", { pieces: Pieces }, ({ pieces }) => {
    const mappings = pieces.join("")
    Assert.equals(Option.getOrUndefined(Result.getSuccess(SourceMap.decode(mappings))), decodeSimply(mappings))
  }, { arbitrary: { runs: 1000 } })

  it("puts segments in order, which source maps do not have to be in", () => {
    const [first, second, third] = [{ line: 0, column: 5 }, { line: 1, column: 1 }, { line: 1, column: 2 }]
    Assert.equals(decode(SourceMap.encode([first!, third!, second!])), [first, second, third])
  })

  it("says which segment is wrong, and where", () => {
    const input = "AAAA;AAAA,AA,AAAA"
    const error = new EncodingError({
      module: "SourceMap",
      kind: "Decode",
      input,
      message: `Invalid segment "AA" at 10`
    })
    Assert.equals(SourceMap.decode(input), Result.fail(error))
  })

  it("does not read what an earlier source map left in the buffer", () => {
    decode("AAAA,AAAA;AAAA")
    Assert.equals(decode("C"), [{ line: 0, column: 1 }])
    Assert.isTrue(Result.isFailure(SourceMap.decode("AA")))
  })

  it("reads and writes what just fits the buffer, or just does not", () => {
    const most = 2 ** 31 - 1
    for (const line of [2 ** 20 - 38, 2 ** 20 - 37, 2 ** 20 - 36]) {
      const mappings = `${";".repeat(line)}A,${"+/////D".repeat(5)}`
      const segments = [
        { line, column: 0 },
        { line, column: most, source: most, originalLine: most, originalColumn: most, name: most }
      ]
      Assert.equals(decode(mappings), segments)
      Assert.equals(SourceMap.encode(segments), mappings)
    }
  })
})

describe("encode", () => {
  it.prop("writes what decode reads", { segments }, ({ segments }) => {
    Assert.equals(decode(SourceMap.encode(segments)), segments)
  })

  it("writes no more than it has to", () => {
    // Two numbers of one digit, then one of two digits, and a line without segments.
    const segments = [{ line: 0, column: 15 }, { line: 0, column: 0 }, { line: 2, column: 16 }]
    Assert.equals(SourceMap.encode(segments), "e,f;;gB")
    Assert.equals(SourceMap.encode([]), "")
  })

  it("takes source maps of any size", () => {
    // The numbers have seven digits, and the last segment follows more lines than there are bytes before it.
    const segments = Array.from({ length: 40_000 }, (_, index) => {
      const place = index % 2 === 0 ? 2 ** 31 - 1 : 0
      const line = index < 39_999 ? index : 9_000_000
      return { line, column: place, source: place, originalLine: place, originalColumn: place, name: place }
    })
    const mappings = SourceMap.encode(segments)
    Assert.isTrue(mappings.length > 10_000_000)
    // Not `Assert.equals`, which would print all of them.
    Assert.isTrue(Equal.equals(decode(mappings), segments))
  })

  it("refuses segments that are out of order", () => {
    const { message } = Assert.throws(
      () => SourceMap.encode([{ line: 1, column: 0 }, { line: 0, column: 0 }]),
      Cause.IllegalArgumentError
    )
    Assert.equals(message, "Segments are not in the order of the generated code")
  })
})

describe("Mappings", () => {
  const Json = Schema.fromJsonString(Schema.Struct({ mappings: SourceMap.Mappings }))

  it.effect("reads and writes segments as part of the JSON around them", () =>
    Effect.gen(function*() {
      const value = { mappings: [{ line: 1, column: 0, source: 0, originalLine: 0, originalColumn: 1 }] }
      Assert.equals(yield* Schema.decodeEffect(Json)(`{"mappings":";AAAC"}`), value)
      Assert.equals(yield* Schema.encodeEffect(Json)(value), `{"mappings":";AAAC"}`)
    }))

  it.effect("fails with the place of a wrong segment", () =>
    Effect.gen(function*() {
      const { message } = yield* Effect.flip(Schema.decodeEffect(Json)(`{"mappings":"A,AA"}`))
      Assert.includes(message, `Invalid segment "AA" at 2`)
      Assert.includes(message, `["mappings"]`)
      const wrongType = yield* Effect.flip(Schema.encodeUnknownEffect(Json)({ mappings: "A" }))
      Assert.includes(wrongType.message, `["mappings"]`)
    }))
})
